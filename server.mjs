import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = process.env.DATA_DIR || new URL('./data/', import.meta.url).pathname;
const dataPath = process.env.DATA_DIR || new URL('./data/', import.meta.url);
mkdirSync(dataPath, { recursive: true });
const db = new DatabaseSync(process.env.DATA_DIR ? join(dataDir, 'photos.sqlite') : new URL('./data/photos.sqlite', import.meta.url));
db.exec(`PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY, grp INTEGER NOT NULL, task TEXT NOT NULL,
    created INTEGER NOT NULL, image BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS answers (
    qid TEXT NOT NULL, grp INTEGER NOT NULL, choice TEXT NOT NULL, updated INTEGER NOT NULL,
    PRIMARY KEY (qid, grp)
  )`);
const insert = db.prepare('INSERT OR IGNORE INTO photos VALUES (?, ?, ?, ?, ?)');
const find = db.prepare('SELECT image FROM photos WHERE id=?');
const receipt = db.prepare('SELECT grp, task FROM photos WHERE id=?');
const list = db.prepare('SELECT id, grp AS "group", task, created FROM photos ORDER BY created DESC, rowid DESC');
const deletePhotos = db.prepare('DELETE FROM photos WHERE id IN (SELECT value FROM json_each(?))');
const upsertAnswer = db.prepare(`INSERT INTO answers (qid, grp, choice, updated) VALUES (?, ?, ?, ?)
  ON CONFLICT(qid, grp) DO UPDATE SET choice=excluded.choice, updated=excluded.updated`);
const listAnswers = db.prepare('SELECT qid, grp AS "group", choice, updated FROM answers ORDER BY qid, grp');
const clearAnswers = db.prepare('DELETE FROM answers');
const questionIds = new Set([
  'acid-strength', 'iodine-role', 'iodine-agent', 'trial-yield', 'trial-profit'
]);
const tasks = {
  'bromine-flowchart': '苦卤提溴 · 流程箭头图',
  'iodine-prep': '浸取液准备 · 方程式与答案', 'iodine-oxidants': '三种氧化剂 · 方程式表格',
  'iodine-equation': '碘离子氧化 · 离子方程式', 'iodine-extraction': '碘的提取 · 实验记录',
  'bromine-acid': '苦卤酸化 · 离子方程式', 'bromine-oxidation': '溴离子氧化 · 离子方程式',
  'bromine-enrichment': '溴的富集 · 化学方程式', 'bromine-tail': '尾气吸收 · 化学方程式'
};
const staticFiles = new Map([
  ['/', 'index.html'], ['/index.html', 'index.html'], ['/3d-embed.html', '3d-embed.html'],
  ['/student.js', 'student.js'], ['/teacher', 'teacher/index.html'],
  ['/teacher/', 'teacher/index.html'], ['/teacher.html', 'teacher/index.html']
]);
const digest = value => createHash('sha256').update(value).digest();
const password = digest(process.env.TEACHER_PASSWORD || '1206');
const sessions = new Map();
const attempts = new Map();
setInterval(() => {
  for (const [token, expiry] of sessions) if (expiry <= Date.now()) sessions.delete(token);
  for (const [ip, entry] of attempts) if (entry.until <= Date.now()) attempts.delete(ip);
}, 60000).unref();

function fail(status, message) { throw Object.assign(new Error(message), { status }); }
async function body(req, limit) {
  if (Number(req.headers['content-length']) > limit) fail(413, '文件过大');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) fail(413, '文件过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    const origin = req.headers.origin;
    const pagesOrigin = process.env.STUDENT_ORIGIN || 'https://hjx-xxx.github.io';
    const pagesRequest = origin === pagesOrigin;
    if (origin && pathname.startsWith('/api/')) {
      if (!pagesRequest && new URL(origin).host !== req.headers.host) fail(403, '来源未开放');
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' });
        return res.end();
      }
    }
    if (req.method === 'GET' && staticFiles.has(pathname)) {
      const file = staticFiles.get(pathname);
      res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
      return res.end(readFileSync(new URL(file, import.meta.url)));
    }
    if (req.method === 'POST' && pathname === '/api/photos') {
      const group = Number(searchParams.get('group')), task = searchParams.get('task'), id = searchParams.get('id');
      if (!Number.isInteger(group) || group < 1 || group > 99 || !Object.hasOwn(tasks, task) || !/^[a-f0-9]{32}$/.test(id || '')) fail(400, '无效的组号、任务或提交编号');
      if (req.headers['content-type'] !== 'image/jpeg') fail(415, '需要 JPEG 照片');
      const image = await body(req, 6 * 1024 * 1024);
      if (image.length < 4 || image.readUInt16BE(0) !== 0xffd8 || image.readUInt16BE(image.length-2) !== 0xffd9) fail(415, '图片格式无效');
      if (!insert.run(id, group, task, Date.now(), image).changes) {
        const previous = receipt.get(id);
        if (previous.grp !== group || previous.task !== task) fail(409, '提交编号冲突');
      }
      return json(res, 200, { id });
    }
    if (req.method === 'POST' && pathname === '/api/answers') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, '需要 JSON 格式');
      const payload = await body(req, 4096);
      let data;
      try { data = JSON.parse(payload); } catch { fail(400, '请求格式有误'); }
      const group = Number(data.group), { qid, choice } = data;
      if (!Number.isInteger(group) || group < 1 || group > 99) fail(400, '无效的组号');
      if (!questionIds.has(qid)) fail(400, '无效的题目');
      if (typeof choice !== 'string' || !choice.trim() || choice.length > 40) fail(400, '无效的选择');
      upsertAnswer.run(qid, group, choice.trim(), Date.now());
      return json(res, 200, { ok: true });
    }
    const cookie = (req.headers.cookie || '').match(/(?:^|;\s*)teacher=([a-f0-9]{64})(?:;|$)/)?.[1];
    const session = pagesRequest ? req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] : cookie;
    const cookieFlags = '; Path=/; HttpOnly; SameSite=Strict' + (process.env.COOKIE_SECURE === '1' ? '; Secure' : '');
    if (req.method === 'POST' && pathname === '/api/login') {
      const ip = req.socket.remoteAddress;
      const entry = attempts.get(ip);
      if (entry?.until > Date.now() && entry.count >= 10) fail(429, '尝试过多，请稍后再试');
      const provided = await body(req, 1024);
      if (!timingSafeEqual(digest(provided), password)) {
        const recent = entry?.until > Date.now() ? entry : { count: 0, until: Date.now()+60000 };
        recent.count++; attempts.set(ip, recent);
        fail(401, '密码错误');
      }
      attempts.delete(ip);
      const token = randomBytes(32).toString('hex');
      sessions.set(token, Date.now() + 8 * 3600000);
      if (pagesRequest) return json(res, 200, { ok: true, token });
      res.setHeader('Set-Cookie', 'teacher=' + token + '; Max-Age=28800' + cookieFlags);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && pathname === '/api/logout') {
      sessions.delete(session);
      res.setHeader('Set-Cookie', 'teacher=; Max-Age=0' + cookieFlags);
      return json(res, 200, { ok: true });
    }
    const deletingPhotos = req.method === 'DELETE' && pathname === '/api/photos';
    if (deletingPhotos || (req.method === 'GET' && (pathname === '/api/photos' || pathname.startsWith('/api/photos/')))) {
      if (!(sessions.get(session) > Date.now())) fail(401, '请登录');
      if (deletingPhotos) {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, '需要 JSON 格式');
        const payload = await body(req, 1024 * 1024);
        let ids;
        try { ids = JSON.parse(payload)?.ids; } catch { fail(400, '请求格式有误'); }
        if (!Array.isArray(ids) || !ids.length || !ids.every(id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id))) {
          fail(400, '请选择有效的照片');
        }
        return json(res, 200, { deleted: deletePhotos.run(JSON.stringify(ids)).changes });
      }
      if (pathname === '/api/photos') return json(res, 200, list.all().map(row => ({ ...row, task: tasks[row.task] })));
      const row = find.get(pathname.slice('/api/photos/'.length));
      if (!row) fail(404, '照片不存在');
      res.setHeader('Content-Type', 'image/jpeg');
      return res.end(row.image);
    }
    if (pathname === '/api/answers' && (req.method === 'GET' || req.method === 'DELETE')) {
      if (!(sessions.get(session) > Date.now())) fail(401, '请登录');
      if (req.method === 'DELETE') return json(res, 200, { cleared: clearAnswers.run().changes });
      return json(res, 200, listAnswers.all());
    }
    fail(404, '地址不存在');
  } catch (error) {
    if (!error.status) console.error(error.message);
    json(res, error.status || 500, { error: error.status ? error.message : '服务器处理失败' });
  }
});
server.listen(Number(process.env.PORT || 8080), process.env.HOST || '0.0.0.0', () => {
  console.log('学习工坊已启动，端口 ' + server.address().port);
});
