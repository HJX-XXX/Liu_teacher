# 海洋资源学习工坊

使用 Node.js 24（含内置 SQLite），无需安装 npm 依赖。在项目目录启动：

```sh
node server.mjs
```

学生页为 `http://localhost:8080/`，教师页为 `http://localhost:8080/teacher`，默认教师密码为 `1206`。学生首次进入时选择组号，手机会记住所选小组，可以在任务启动页更换。五道拍照任务均支持预览并确认提交。教师登录后可查看、放大照片。教师会话在八小时后或服务重启后失效。

## 在虚拟机运行

把此目录部署到装有 Node.js 24 的虚拟机上。将公司的 HTTPS 网关代理到服务端口并保留 Host 请求头，让师生通过同一个 HTTPS 域名访问。学生使用网站根路径，教师使用 `/teacher`。可以用系统服务托管 `node server.mjs`。默认数据库位于 `data/photos.sqlite`，照片和提交记录一同持久化在 SQLite 中。将数据目录放到持久化磁盘，备份时停止服务后复制整个数据目录。

Linux 启动示例（确保运行账号可写数据目录）：

```sh
PORT=8080 DATA_DIR=/srv/workshop-data COOKIE_SECURE=1 node server.mjs
```

可选环境变量 `HOST` 控制监听地址，`TEACHER_PASSWORD` 覆盖默认教师密码。默认密码已公开，公网部署时可通过此变量设置独立密码。每次提交绑定组号和题目，同一次上传的网络重试使用同一编号。新拍一张会生成新记录。

## 保留 GitHub Pages 学生网址

将学生页 `index.html` 中 `meta[name="workshop-api"]` 的 `content` 填成虚拟机的 HTTPS 服务根地址，并把 `index.html`、`student.js` 和 `3d-embed.html` 发布到原 GitHub Pages。后端设置 `STUDENT_ORIGIN=https://hjx-xxx.github.io`。网关需允许 POST、OPTIONS 和至少 6 MiB 请求体。教师直接访问虚拟机 HTTPS 域名下的 `/teacher`，数据库目录只供后端使用。

