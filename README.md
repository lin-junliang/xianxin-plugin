<h1 align="center">xianxin-plugin</h1>

<div align="center">

B 站动态与直播订阅推送 · <a href="https://github.com/yoimiya-kokomi/Miao-Yunzai">Miao-Yunzai</a> 插件

</div>

## ✨ 功能

| 命令 | 🌰 |
| --- | --- |
| B站功能 | ` #订阅 UID ` / ` #订阅 直播 UID ` - 检测 up 的 B 站动态并推送（空格可省）<br/>` #取消订阅 UID ` / ` #取消订阅 直播 UID ` - 取消对应推送<br/>` #推送列表 ` - 查看本群已添加的 up 推送<br/>` #手动推送 ` - 手动检查并推送本群订阅<br/>` #推送测试 ` - 按订阅规则取全群最近 5 条动态，从早到晚推送<br/>` #搜索up xxx ` - 按昵称在 B 站搜索 up<br/>` #up UID ` - 查看 up 详情<br/>` #闲心命令 ` - 查看本插件帮助 |

## 📦 安装

在 Miao-Yunzai 根目录执行：

```bash
git clone --depth=1 https://github.com/lin-junliang/xianxin-plugin ./plugins/xianxin-plugin/
```

重启进程生效，日志出现 `闲心插件 vX.X.X 初始化~` 即加载成功；更新用 `git -C ./plugins/xianxin-plugin pull`。

## ⚙️ 锅巴

配置页末尾有「订阅总览」，只读列出每个群订阅的 up（UID、昵称、动态类型），每组数据实时读取 `config/bilibili.push.yaml`，改动仍用群内指令。

## 🖥 依赖

- [Miao-Yunzai v3](https://github.com/yoimiya-kokomi/Miao-Yunzai)
- `node-fetch`、`md5`、`yaml`、`chokidar`、`lodash`、`moment`（喵崽宿主自带，缺了在根目录 `npm i` 补装）

## ⚙️ 配置

配置位于 `plugins/xianxin-plugin/config/bilibili.set.yaml`，首次载入时由 `defSet/bilibili/set.yaml` 自动生成。也可在锅巴后台调整。

## 🌈 其他

- 素材来源于网络，仅供交流学习使用
- 严禁用于任何商业用途和非法行为
- 原插件作者：[@闲心](https://github.com/xianxincoder)（GPLv3，原仓库 [xianxin-plugin](https://github.com/xianxincoder/xianxin-plugin)）
- 本插件的梳理、改造与文档整理由 豆包（Doubao）协助完成
