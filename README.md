# 牛一把 · 联机版

南方牛牛（通比）网页游戏。朋友用浏览器打开你的网址，起个昵称就能进房间一起玩，不需要注册任何账号。

- 发牌、比牌都在服务器上算，谁也看不到别人没亮的牌，也改不了自己的牌。
- 眯牌（眯角、眯边）、先开几张、牛几提示都在每个人自己的浏览器里。
- 没进房间时可以和电脑玩单机。
- 积分只记输赢，不涉及真钱；房间和积分存在服务器内存里，服务器重启就清空。

## 文件

```
server.js          服务器（只用 Node 自带模块，不用 npm install）
index.html         游戏页面
Dockerfile         想用 Docker 部署时用
```

## 先在自己电脑上试

需要 Node.js 18 或更新版本（https://nodejs.org 下载安装）。

```
cd niuyiba-online
node server.js
```

浏览器打开 http://localhost:3000 。
同一个 Wi-Fi 下的朋友，用 `http://你电脑的局域网IP:3000` 就能进来（Windows 用 `ipconfig`、Mac 用 `ipconfig getifaddr en0` 查 IP）。

## 放到网上，让外地朋友也能玩

任选一种。

### 方法一：云服务器（最稳定）

买一台最便宜的云服务器（新加坡或香港机房，国内朋友访问一般没问题；国内机房绑域名需要备案），装好 Node.js 后：

```
# 把整个文件夹传上去，然后
cd niuyiba-online
PORT=80 node server.js
```

朋友访问 `http://服务器IP` 就行。想让它一直在后台跑：

```
npm install -g pm2
PORT=80 pm2 start server.js --name niuyiba
pm2 save && pm2 startup
```

记得在云服务器的安全组 / 防火墙里放行 80 端口。想用 https 和域名，可以在前面加一层 Caddy 或 Nginx。

### 方法二：Render / Railway 这类托管平台（不用管服务器）

1. 把这个文件夹上传到一个 GitHub 仓库。
2. 在 Render（render.com）新建 Web Service，选这个仓库。
3. Build Command 留空，Start Command 填 `node server.js`。
4. 部署完成后会给你一个 `https://xxx.onrender.com` 的网址，发给朋友。

免费套餐没人访问一段时间后会休眠，第一次打开要等几十秒，休眠后房间和积分会清空。

### 方法三：Docker

```
docker build -t niuyiba .
docker run -d -p 80:3000 --restart=always niuyiba
```

## 怎么玩

1. 打开网址，点「和朋友联机」，填昵称，点「开个新房间」，得到 4 位房间号。
2. 点「复制邀请链接」发给朋友（链接里带着房间号，朋友打开填个昵称就进来了），或者让朋友自己输入房间号。
3. 人齐了任何人点「发牌」。每人五张扣着，自己选先开几张，剩下的眯（掀角眯角、掀边眯边），看完点「亮牌」。
4. 都亮牌后自动通比结算：每两个人比一次，输的给赢的「赢家牌型倍数」的分。
5. 有人掉线不亮牌，发牌 40 秒后可以点「不等了，直接开」，没亮牌的这局不算。

一个房间最多 10 人。倍率和特殊牌型按点「发牌」那个人的设置算。
