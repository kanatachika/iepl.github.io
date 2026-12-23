# live2d/ — 本地托管的看板娘资源

看板娘的运行库、台词和 Rice 模型随站点同域部署。新闻阅读页不加载看板娘。

## 来源

- 控件代码与运行库：https://github.com/letere-gzj/live2d-widget-v3
  - 挂件与台词的上游版本；本站样式源码为 `src/styles/waifu.css`
  - `Core/live2dcubismcore.js`（Live2D Cubism Core）
  - `live2d-sdk.js`（对接 Cubism SDK for Web v5）
  - 该项目基于 https://github.com/stevenjoezhang/live2d-widget 二次开发
- 模型 `Rice`：上述项目 `Resources/model/Rice/`，按其 README 说明为
  Live2D 官方 SDK 自带示例模型。

## 加载与维护

- `src/js/ambient.js` 在页面加载完成、可见且浏览器空闲时请求 `loader.js`。构建器把挂件样式写入 `dist/live2d/waifu.css`，不复制本目录的旧样式。
- 宽度不足 1024px、开启省流或减少动态、使用 2G 网络或本会话已收起挂件时，只显示 Rice 按钮。其余情况下自动展开。收起状态保存在 `sessionStorage` 的 `tachika:waifu-state`。
- `waifu-tips.js` 首次展开时在实际画布上检查 WebGL2，加载 Cubism Core、`live2d-sdk.js` 和 `Resources/model_list.json` 中的第一个模型（本站仅有 Rice）。不支持 WebGL2 时隐藏挂件。
- `live2d-sdk.js` 含本站的调度逻辑。纹理就绪后绘制首帧；在滚动、切到后台、收起挂件或开启减少动态时停止连续绘制。无输入 5 秒后停止待机动画；主动触发的 TapBody 动作可播完。同页再次展开和浏览器前进后退缓存恢复时复用已有模型。
- 请求模型后 15 秒仍未就绪会显示重试按钮。若 WebGL2 上下文丢失，本页隐藏挂件。更新上游运行库时请复查这些行为及模型的交互、拍照功能。

## 授权说明

本目录未附控件上游的独立 LICENSE。Live2D Cubism Core 与示例模型的使用受 Live2D 相关许可约束；再分发或商用前请核对上游及 Live2D 授权条款。
