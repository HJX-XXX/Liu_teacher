'use strict';

// Pages hosts the static student page; the classroom server serves its own API.
const apiBase = location.hostname.endsWith('.github.io')
  ? document.querySelector('meta[name="workshop-api"]').content.replace(/\/$/, '')
  : '';
const groupKey = 'liu-workshop-group';
const picker = document.querySelector('#group-number');
const dialog = document.querySelector('#group-dialog');
const changeGroup = document.querySelector('#group-switch');
let group = '';
for (let n = 1; n <= 10; n++) picker.add(new Option('第 ' + n + ' 组', n));
try { picker.value = localStorage.getItem(groupKey) || ''; } catch {}
group = picker.value;
function updateGroup() {
  changeGroup.textContent = '第 ' + group + ' 组 · 更换组号';
  document.querySelectorAll('.send-photo').forEach(button => {
    button.textContent = '以第 ' + group + ' 组提交';
  });
}
if (group) updateGroup();
else dialog.showModal();
changeGroup.onclick = () => { picker.value = group; dialog.showModal(); };
dialog.oncancel = event => { if (!group) event.preventDefault(); };
document.querySelector('#group-form').onsubmit = event => {
  event.preventDefault();
  group = picker.value;
  try { localStorage.setItem(groupKey, group); } catch {}
  updateGroup();
  dialog.close();
};

async function preparePhoto(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const scale = Math.min(1, 1920 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .88));
  if (!blob) throw new Error('无法处理图片，请重新拍摄');
  return blob;
}

document.querySelectorAll('.upl').forEach(box => {
  const input = box.querySelector('input');
  const choose = box.querySelector('.upl-btn');
  const preview = box.querySelector('.upl-preview');
  const discard = document.createElement('button');
  discard.type = 'button';
  discard.className = 'upl-del';
  discard.textContent = '移除预览';
  discard.onclick = () => {
    URL.revokeObjectURL(url);
    url = '';
    preview.replaceChildren();
    send.hidden = true;
    status.textContent = '';
  };
  const send = document.createElement('button');
  const status = document.createElement('p');
  send.type = 'button';
  send.className = 'upl-btn send-photo';
  send.textContent = '以第 ' + group + ' 组提交';
  send.hidden = true;
  status.setAttribute('role', 'status');
  box.append(send, status);
  let url = '', submissionId = '', intendedGroup = '';
  choose.onclick = () => input.click();
  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(file);
    const img = new Image();
    img.alt = '待提交的学习单';
    img.src = url;
    const item = document.createElement('div');
    item.className = 'upl-item';
    item.append(img, discard);
    preview.replaceChildren(item);
    submissionId = '';
    input.value = '';
    send.hidden = false;
    status.textContent = '请确认照片清晰后提交，也可以重新拍摄。';
    const model = document.getElementById(box.dataset.reveal);
    if (model && model.style.display === 'none') {
      model.style.display = '';
      document.getElementById(model.id + 'Hint').hidden = true;
      const frame = model.querySelector('iframe[data-src]');
      frame.src = frame.dataset.src;
      model.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };
  send.onclick = async () => {
    if (!group) { dialog.showModal(); return; }
    send.disabled = choose.disabled = discard.disabled = true;
    const submittedGroup = group;
    status.textContent = '正在提交…';
    try {
      if (!submissionId || intendedGroup !== submittedGroup) {
        submissionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
        intendedGroup = submittedGroup;
      }
      const photo = await preparePhoto(url);
      const query = new URLSearchParams({ group: submittedGroup, task: box.dataset.task, id: submissionId });
      const response = await fetch(apiBase + '/api/photos?' + query, { method: 'POST', body: photo, signal: AbortSignal.timeout(45000) });
      if (!response.ok) throw new Error('上传失败，请重试');
      const receipt = await response.json();
      if (receipt.id !== submissionId) throw new Error('未收到提交回执，请重试');
      status.textContent = '第 ' + submittedGroup + ' 组已提交，老师可以查看。';
      send.hidden = true;
    } catch (err) {
      status.textContent = '未确认提交成功。请检查网络后重试，或重新选择照片。';
    } finally { send.disabled = choose.disabled = discard.disabled = false; }
  };
});
