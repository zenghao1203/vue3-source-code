# Vue3 源码学习项目

## 项目结构

```
vue3-source-code/
├── vue3-source/          # Vue3 源码
│   └── packages/
│       ├── reactivity/   # 响应式系统
│       ├── runtime-core/ # 运行时核心
│       ├── runtime-dom/  # DOM 相关运行时
│       ├── compiler-dom/ # DOM 编译器
│       ├── compiler-core/# 编译器核心
│       ├── compiler-sfc/ # 单文件组件编译器
│       ├── shared/       # 共享工具
│       └── vue/         # 主入口
│
└── vue3-learning/       # 学习调试项目
    ├── main.js          # 示例代码
    ├── vite.config.js   # Vite 配置 (已配置源码 alias)
    └── index.html       # 入口 HTML
```

## 启动项目

```bash
cd vue3-learning
npm run dev
```

访问 http://localhost:5173/

## 断点调试方法

### 方法一：VSCode 断点调试

1. 在 `vue3-learning` 目录安装 VSCode Chrome Debugger 扩展
2. 按 F5 选择 "Chrome" 创建 `launch.json`:
```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "chrome",
      "request": "launch",
      "name": "Vue3 Debug",
      "url": "http://localhost:5173",
      "webRoot": "${workspaceFolder}",
      "sourceMaps": true,
      "breakOnLoad": true,
      "sourceMapPathOverrides": {
        "webpack://vue3-source/packages/*": "${workspaceFolder}/../vue3-source/packages/*"
      }
    }
  ]
}
```

3. 在源码 `vue3-source/packages/reactivity/src/effect.ts` 等文件中设置断点
4. F5 开始调试

### 方法二：浏览器 DevTools 直接调试

1. 启动项目后，打开浏览器访问 http://localhost:5173/
2. 按 F12 打开开发者工具
3. 在 Source 面板中找到 `webpack://vue3-source/packages/` 目录
4. 在源码中设置断点

### 方法三：Node.js 调试 (单元测试)

```bash
cd vue3-source
pnpm test-unit
```

可以在 VSCode 中配置 Jest/Vitest 调试配置：

```json
{
  "type": "node",
  "request": "launch",
  "name": "Vitest",
  "runtimeExecutablePath": "${workspaceFolder}/node_modules/.bin/vitest",
  "args": ["run"],
  "cwd": "${workspaceFolder}/../vue3-source",
  "sourceMaps": true
}
```

## 关键源码位置

| 功能 | 源码路径 |
|------|---------|
| 响应式 (ref/reactive) | `packages/reactivity/src/` |
| computed | `packages/reactivity/src/computed.ts` |
| watch | `packages/runtime-core/src/apiWatch.ts` |
| setup | `packages/runtime-core/src/components/setup.ts` |
| createApp | `packages/runtime-dom/src/index.ts` |
| 编译器入口 | `packages/compiler-dom/src/index.ts` |
| SFC 解析 | `packages/compiler-sfc/src/parse.ts` |
| 虚拟 DOM | `packages/runtime-core/src/vnode.ts` |
| 组件实例 | `packages/runtime-core/src/componentInstance.ts` |
| 渲染更新 | `packages/runtime-core/src/renderer.ts` |

## 推荐学习顺序

1. ** reactivity ** - 响应式原理 (最独立,最好理解)
   - `ref.ts`, `reactive.ts`, `effect.ts`, `computed.ts`

2. ** runtime-core ** - 组件和渲染核心
   - `componentInstance.ts`, `componentProps.ts`, `setup.ts`

3. ** compiler-dom ** - 模板编译
   - 从 `parse` -> `transform` -> `codegen`

4. ** runtime-dom ** - DOM 操作
   - `nodeOps.ts`, `patchAttr.ts`
