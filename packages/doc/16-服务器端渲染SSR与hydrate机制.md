# Vue3 服务器端渲染 (SSR) 与 Hydrate 机制

## 概述

Vue3 的服务器端渲染 (Server-Side Rendering, SSR) 是一种在服务器上渲染 Vue 组件为 HTML 字符串的技术，然后客户端通过 **Hydration** 机制将 Vue 的响应式系统与已有的 DOM 绑定起来。

### 核心价值

```
┌─────────────────────────────────────────────────────────────────┐
│                        SSR 核心价值                              │
├─────────────────────────────────────────────────────────────────┤
│  1. SEO 优化 - 搜索引擎可以抓取完整的 HTML 内容                   │
│  2. 首屏加载性能 - 用户更快看到有意义的内容                       │
│  3. 同构应用 - 同一套代码同时运行在服务端和客户端                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## 一、核心流程

### 1.1 SSR 整体流程

```
┌──────────────┐     ┌─────────────────┐     ┌──────────────────┐
│   客户端请求  │────>│   Node.js 服务器  │────>│   renderToString │
└──────────────┘     └─────────────────┘     └──────────────────┘
                                                          │
                                                          ▼
┌──────────────┐     ┌─────────────────┐     ┌──────────────────┐
│   浏览器渲染  │<────│   HTML + JSON    │<────│   SSR Buffer     │
│   (Hydrate)  │     │   (已渲染的HTML) │     │   (字符串拼接)   │
└──────────────┘     └─────────────────┘     └──────────────────┘
```

### 1.2 Hydration 流程

```
┌─────────────────────────────────────────────────────────────────┐
│                        Hydration 流程                           │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│   服务端返回的 HTML:                                             │
│   ┌─────────────────────────────────────────────────────────┐   │
│   │ <div id="app"><div>Hello World</div></div>            │   │
│   └─────────────────────────────────────────────────────────┘   │
│                            │                                     │
│                            ▼                                     │
│   客户端接收到 HTML 后:                                           │
│   1. 创建虚拟 DOM (VNode) - 基于组件代码                        │
│   2. 遍历 VNode 树，与真实 DOM 逐节点比对                        │
│   3. 将 Vue 响应式系统绑定到已有 DOM 上                         │
│   4. 绑定事件处理器                                             │
│                            │                                     │
│                            ▼                                     │
│   结果: 静态 HTML + Vue 响应式能力 = 完整 SPA                  │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### 1.3 渲染流程对比

```
┌─────────────────────────────────────────────────────────────────────┐
│                     客户端渲染 vs SSR vs Hydration                   │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  纯客户端渲染 (CSR):                                                │
│  ┌────────┐     ┌────────┐     ┌────────┐     ┌────────┐           │
│  │ 请求   │────>│ 空 HTML │────>│ 下载 JS │────>│ 渲染   │           │
│  └────────┘     └────────┘     └────────┘     └────────┘           │
│                  (白屏)        (等待)        (完成)                   │
│                                                                      │
│  SSR (服务端渲染):                                                   │
│  ┌────────┐     ┌────────┐     ┌────────┐                           │
│  │ 请求   │────>│ 完整   │────>│  hydrate │                          │
│  └────────┘     │ HTML   │     │  绑定响应式 │                        │
│                 └────────┘     └────────┘                            │
│                 (有内容)       (快速交互)                             │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 二、renderToString - 同步字符串渲染

### 2.1 源码分析

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/server-renderer/src/renderToString.ts`

```typescript
// 第 70-97 行
export async function renderToString(
  input: App | VNode,
  context: SSRContext = {},
): Promise<string> {
  // 1. 如果是原始 VNode，用 createApp 包装
  if (isVNode(input)) {
    return renderToString(createApp({ render: () => input }), context)
  }

  // 2. 创建 VNode
  const vnode = createVNode(input._component, input._props)
  vnode.appContext = input._context

  // 3. 将 SSR Context 注入到应用树
  input.provide(ssrContextKey, context)

  // 4. 渲染组件获取 Buffer
  const buffer = await renderComponentVNode(vnode)

  // 5. 展开 Buffer 为字符串
  const result = await unrollBuffer(buffer as SSRBuffer)

  // 6. 解析 Teleport
  await resolveTeleports(context)

  // 7. 清理 watcher
  if (context.__watcherHandles) {
    for (const unwatch of context.__watcherHandles) {
      unwatch()
    }
  }

  return result
}
```

### 2.2 Buffer 展开机制

```typescript
// 第 14-50 行 - 嵌套 Buffer 展开
function nestedUnrollBuffer(
  buffer: SSRBuffer,
  parentRet: string,
  startIndex: number,
): Promise<string> | string {
  // 如果没有异步内容，同步展开
  if (!buffer.hasAsync) {
    return parentRet + unrollBufferSync(buffer)
  }

  let ret = parentRet
  for (let i = startIndex; i < buffer.length; i += 1) {
    const item = buffer[i]
    if (isString(item)) {
      ret += item
      continue
    }

    // 处理 Promise
    if (isPromise(item)) {
      return item.then(nestedItem => {
        buffer[i] = nestedItem
        return nestedUnrollBuffer(buffer, ret, i)
      })
    }

    // 递归处理嵌套 Buffer
    const result = nestedUnrollBuffer(item, ret, 0)
    if (isPromise(result)) {
      return result.then(nestedItem => {
        buffer[i] = nestedItem
        return nestedUnrollBuffer(buffer, '', i)
      })
    }

    ret = result
  }

  return ret
}
```

### 2.3 使用示例

```javascript
// 服务端
import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'
import App from './App.vue'

async function handleRequest(req, res) {
  const context = {
    url: req.url,
    cookies: req.headers.cookie
  }

  const app = createSSRApp({
    render() {
      return h(App)
    }
  })

  // 将 context 传递给组件 via provide/inject
  app.provide('ssrContext', context)

  const html = await renderToString(app, context)
  res.end(`<!DOCTYPE html>${html}`)
}
```

---

## 三、renderToStream - 流式 SSR

### 3.1 源码分析

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/server-renderer/src/renderToStream.ts`

```typescript
// 第 56-92 行
export function renderToSimpleStream<T extends SimpleReadable>(
  input: App | VNode,
  context: SSRContext,
  stream: T,
): T {
  // 包装原始 VNode
  if (isVNode(input)) {
    return renderToSimpleStream(
      createApp({ render: () => input }),
      context,
      stream,
    )
  }

  // 创建 VNode 并注入 context
  const vnode = createVNode(input._component, input._props)
  vnode.appContext = input._context
  input.provide(ssrContextKey, context)

  // 异步渲染并推送到流
  Promise.resolve(renderComponentVNode(vnode))
    .then(buffer => unrollBuffer(buffer, stream))  // 边渲染边推送
    .then(() => resolveTeleports(context))
    .then(() => {
      if (context.__watcherHandles) {
        for (const unwatch of context.__watcherHandles) {
          unwatch()
        }
      }
    })
    .then(() => stream.push(null))  // 结束流
    .catch(error => {
      stream.destroy(error)
    })

  return stream
}
```

### 3.2 流式渲染 vs 字符串渲染

```
┌─────────────────────────────────────────────────────────────────┐
│                   renderToString vs renderToStream              │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  renderToString (完整渲染后返回):                                │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ 请求 ──> [████████████░░░░░░░░░░] ──> 完整 HTML 返回      │   │
│  │         (渲染中)          (需要等待全部完成)              │   │
│  └──────────────────────────────────────────────────────────┘   │
│                                                                  │
│  renderToStream (边渲染边推送):                                  │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │ 请求 ──> [██][████][███][░░░][████] ──> HTML 分块返回    │   │
│  │         (渲染一点推送一点，用户更快开始接收)              │   │
│  └──────────────────────────────────────────────────────────┘   │
│                                                                  │
│  优势:                                                            │
│  - 更短的首字节时间 (TTFB)                                        │
│  - 更好的内存使用 (不需要存储完整字符串)                           │
│  - 适合大页面或慢速网络                                           │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### 3.3 使用示例

```javascript
// renderToNodeStream (Node.js 环境)
import { createSSRApp } from 'vue'
import { renderToNodeStream } from '@vue/server-renderer'
import App from './App.vue'

function handleRequest(req, res) {
  const app = createSSRApp(App)
  res.setHeader('Content-Type', 'text/html')
  // 管道到 response，边渲染边推送
  renderToNodeStream(app).pipe(res)
}

// renderToWebStream (现代浏览器环境)
import { renderToWebStream } from '@vue/server-renderer'

function handleRequest(req, res) {
  const app = createSSRApp(App)
  const stream = renderToWebStream(app)
  return new Response(stream, {
    headers: { 'Content-Type': 'text/html' }
  })
}

// pipeToNodeWritable (自定义 Writable)
import { pipeToNodeWritable } from '@vue/server-renderer'

function handleRequest(req, res) {
  const app = createSSRApp(App)
  pipeToNodeWritable(app, {}, res)
}
```

---

## 四、SSR 组件编译

### 4.1 ssrCompile 源码分析

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/server-renderer/src/helpers/ssrCompile.ts`

```typescript
// 第 22-93 行
export function ssrCompile(
  template: string,
  instance: ComponentInternalInstance,
): SSRRenderFunction {
  // ESM 构建不支持运行时编译
  if (!__CJS__) {
    throw new Error(
      `On-the-fly template compilation is not supported in the ESM build...`
    )
  }

  const Component = instance.type as ComponentOptions
  const { isCustomElement, compilerOptions } = instance.appContext.config
  const { delimiters, compilerOptions: componentCompilerOptions } = Component

  // 合并编译器选项
  const finalCompilerOptions: CompilerOptions = extend(
    extend(
      { isCustomElement, delimiters },
      compilerOptions,
    ),
    componentCompilerOptions,
  )

  // 使用缓存
  const cacheKey = JSON.stringify({ template, compilerOptions: finalCompilerOptions })
  const cached = compileCache[cacheKey]
  if (cached) {
    return cached
  }

  // 设置错误处理
  finalCompilerOptions.onError = (err: CompilerError) => {
    if (__DEV__) {
      warn(`[@vue/server-renderer] Template compilation error: ${err.message}`)
    } else {
      throw err
    }
  }

  // 调用编译器
  const { code } = compile(template, finalCompilerOptions)

  // 生成渲染函数
  const requireMap = {
    vue: Vue,
    'vue/server-renderer': helpers,
  }
  const fakeRequire = (id: 'vue' | 'vue/server-renderer') => requireMap[id]
  return (compileCache[cacheKey] = Function('require', code)(fakeRequire))
}
```

### 4.2 编译产物示例

```javascript
// 模板
template: `<div class="container"><h1>{{ title }}</h1><slot /></div>`

// SSR 编译后的大致代码
function ssrRender(context, push, parentInstance) {
  push(`<div`)
  ssrRenderAttrs(context, 'class', 'container', null)
  push(`>`)
  push(`<h1>`)
  ssrInterpolate(context, context.title)
  push(`</h1>`)
  ssrRenderSlot(context, parentInstance, 'default', push)
  push(`</div>`)
}
```

---

## 五、SSR Context 机制

### 5.1 SSRContext 类型定义

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/server-renderer/src/render.ts` (第 48-59 行)

```typescript
export type SSRContext = {
  [key: string]: any
  teleports?: Record<string, string>
  /**
   * @internal
   */
  __teleportBuffers?: Record<string, SSRBuffer>
  /**
   * @internal
   */
  __watcherHandles?: (() => void)[]
}
```

### 5.2 Context 传递流程

```
┌─────────────────────────────────────────────────────────────────┐
│                      SSR Context 传递流程                        │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  renderToString(context)                                         │
│         │                                                        │
│         ▼                                                        │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ app.provide(ssrContextKey, context)                    │    │
│  └─────────────────────────────────────────────────────────┘    │
│         │                                                        │
│         ▼                                                        │
│  组件内通过 inject 获取:                                         │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ const ssrContext = inject(ssrContextKey)               │    │
│  │ // ssrContext.url, ssrContext.cookies, etc.            │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  用途:                                                            │
│  - cookies, headers, 请求数据                                    │
│  - 异步数据加载 (useAsyncData)                                   │
│  - Teleport 目标容器                                             │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### 5.3 使用示例

```javascript
// 服务端入口
import { renderToString } from '@vue/server-renderer'

const context = {
  url: '/user/profile',
  cookies: req.headers.cookie,
  headers: {
    'x-custom-header': req.headers['x-custom-header']
  }
}

const app = createSSRApp({
  setup() {
    // 子组件中获取 context
    const ssrContext = inject(ssrContextKey)
    console.log(ssrContext.url) // '/user/profile'
  }
})

const html = await renderToString(app, context)

// context.teleports 包含 <teleport to="body"> 的内容
console.log(context.teleports) // { body: '<!-- teleport content -->' }
```

---

## 六、Hydration 机制

### 6.1 Hydration 核心源码

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/hydration.ts`

```typescript
// 第 119-135 行 - 入口函数
const hydrate: RootHydrateFunction = (vnode, container) => {
  // 容器为空，执行完整挂载
  if (!container.hasChildNodes()) {
    (__DEV__ || __FEATURE_PROD_HYDRATION_MISMATCH_DETAILS__) &&
      warn(`Attempting to hydrate existing markup but container is empty...`)
    patch(null, vnode, container)
    flushPostFlushCbs()
    container._vnode = vnode
    return
  }

  // 正常 hydration 流程
  hydrateNode(container.firstChild!, vnode, null, null, null)
  flushPostFlushCbs()
  container._vnode = vnode
}
```

### 6.2 hydrateNode 核心逻辑

```typescript
// 第 137-366 行 - 核心 hydration 逻辑
const hydrateNode = (
  node: Node,
  vnode: VNode,
  parentComponent: ComponentInternalInstance | null,
  parentSuspense: SuspenseBoundary | null,
  slotScopeIds: string[] | null,
  optimized = false,
): Node | null => {
  // 1. 获取 VNode 类型信息
  const { type, ref, shapeFlag, patchFlag } = vnode
  let domType = node.nodeType
  vnode.el = node  // 关键：建立 VNode 到真实 DOM 的映射

  // 2. 根据 VNode 类型分发给不同的 hydration 函数
  switch (type) {
    case Text:
      // 文本节点比对
      if (domType !== DOMNodeTypes.TEXT) {
        // 不匹配，创建新的或报错
        nextNode = onMismatch()
      } else {
        // 内容比对
        if ((node as Text).data !== vnode.children) {
          warn(`Hydration text mismatch...`)
          logMismatchError()
          ;(node as Text).data = vnode.children as string
        }
        nextNode = nextSibling(node)
      }
      break

    case VComment:
      // 注释节点处理
      if (isTemplateNode(node)) {
        // 处理 <transition appear> 包装
        replaceNode(...)
      } else if (domType !== DOMNodeTypes.COMMENT || isFragmentStart) {
        nextNode = onMismatch()
      }
      break

    case Fragment:
      // Fragment 处理
      if (!isFragmentStart) {
        nextNode = onMismatch()
      } else {
        nextNode = hydrateFragment(...)
      }
      break

    default:
      if (shapeFlag & ShapeFlags.ELEMENT) {
        // 元素节点
        if (domType !== DOMNodeTypes.ELEMENT || ...) {
          nextNode = onMismatch()
        } else {
          nextNode = hydrateElement(...)
        }
      } else if (shapeFlag & ShapeFlags.COMPONENT) {
        // 组件节点 - 调用 mountComponent
        vnode.slotScopeIds = slotScopeIds
        mountComponent(vnode, container, ...)
      }
  }

  return nextNode
}
```

### 6.3 Hydration 流程图

```
┌─────────────────────────────────────────────────────────────────┐
│                      Hydration 详细流程                           │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  1. 初始化                                                        │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ hydrate(vnode, container)                               │    │
│  │   └─> container.hasChildNodes() ?                       │    │
│  │         ├─ NO:  patch(null, vnode) // 完整挂载           │    │
│  │         └─ YES: hydrateNode() // 开始比对               │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  2. 节点比对 (hydrateNode)                                       │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ 根据 vnode.type 分发:                                    │    │
│  │   ├─ Text    ──> 比对文本内容                           │    │
│  │   ├─ Comment ──> 处理注释/Fragment 标记                │    │
│  │   ├─ Element ──> hydrateElement()                      │    │
│  │   ├─ Component ─> mountComponent() (触发组件 hydration)│    │
│  │   ├─ Teleport ──> teleport.hydrate()                   │    │
│  │   └─ Suspense ──> suspense.hydrate()                   │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  3. 元素 hydration (hydrateElement)                             │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ hydrateElement(el, vnode, ...)                          │    │
│  │   ├─ 处理 children                                      │    │
│  │   │   └─ hydrateChildren()                             │    │
│  │   ├─ 处理 props                                         │    │
│  │   │   └─ patchProp() 对比并绑定事件                     │    │
│  │   └─ 处理 directives/transition                         │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  4.  mismatch 处理 (handleMismatch)                             │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ handleMismatch(node, vnode, ...)                        │    │
│  │   ├─ 警告并记录错误                                     │    │
│  │   ├─ 删除错误节点                                       │    │
│  │   └─ patch(null, vnode) // 挂载正确的节点               │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

---

## 七、Mismatch 检测机制

### 7.1 Mismatch 类型定义

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/hydration.ts` (第 973-987 行)

```typescript
enum MismatchTypes {
  TEXT = 0,        // 文本内容不匹配
  CHILDREN = 1,    // 子节点数量不匹配
  CLASS = 2,       // class 不匹配
  STYLE = 3,       // style 不匹配
  ATTRIBUTE = 4,   // 属性不匹配
}

const MismatchTypeString: Record<MismatchTypes, string> = {
  [MismatchTypes.TEXT]: 'text',
  [MismatchTypes.CHILDREN]: 'children',
  [MismatchTypes.CLASS]: 'class',
  [MismatchTypes.STYLE]: 'style',
  [MismatchTypes.ATTRIBUTE]: 'attribute',
}
```

### 7.2 propHasMismatch 检测

```typescript
// 第 804-904 行
function propHasMismatch(
  el: Element,
  key: string,
  clientValue: any,
  vnode: VNode,
  instance: ComponentInternalInstance | null,
): boolean {
  let mismatchType: MismatchTypes | undefined

  // class 检测 (忽略顺序)
  if (key === 'class') {
    const actual = el.getAttribute('class')
    const expected = normalizeClass(clientValue)
    if (!isSetEqual(toClassSet(actual || ''), toClassSet(expected))) {
      mismatchType = MismatchTypes.CLASS
    }
  }

  // style 检测 (忽略顺序)
  else if (key === 'style') {
    const actualMap = toStyleMap(el.getAttribute('style') || '')
    const expectedMap = toStyleMap(stringifyStyle(normalizeStyle(clientValue)))
    if (!isMapEqual(actualMap, expectedMap)) {
      mismatchType = MismatchTypes.STYLE
    }
  }

  // 属性检测
  else if (...) {
    if (actual !== expected) {
      mismatchType = MismatchTypes.ATTRIBUTE
    }
  }

  // 检查是否允许 mismatch
  if (mismatchType != null && !isMismatchAllowed(el, mismatchType)) {
    warn(`Hydration ${MismatchTypeString[mismatchType]} mismatch...`)
    return true
  }
  return false
}
```

### 7.3 允许 Mismatch 的机制

```typescript
// 第 989-1049 行

// 通过 data-allow-mismatch 属性允许 mismatch
// <div data-allow-mismatch="children"> 允许子节点不匹配
// <div data-allow-mismatch> 允许所有类型不匹配

function isMismatchAllowed(el: Element | null, allowedType: MismatchTypes): boolean {
  // 向上遍历父元素查找 data-allow-mismatch
  while (el && !el.hasAttribute('data-allow-mismatch')) {
    el = el.parentElement
  }
  return isMismatchAllowedByAttr(
    el && el.getAttribute('data-allow-mismatch'),
    allowedType,
  )
}
```

### 7.4 Mismatch 检测示例

```
┌─────────────────────────────────────────────────────────────────┐
│                    常见 Mismatch 场景及处理                       │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  场景 1: 文本内容不匹配                                           │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │ 服务端: <span>{{ message }}</span>  → "<span>Hello</span>" │
│  │ 客户端: message = "World"                               │   │
│  │ 处理: 警告 + 用客户端值覆盖 DOM (开发模式)               │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                  │
│  场景 2: 元素类型不匹配                                          │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │ 服务端: <div>...</div>                                   │   │
│  │ 客户端: <span>...</span>                                  │   │
│  │ 处理: 删除 div，插入 span                                │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                  │
│  场景 3: 子节点数量不匹配                                         │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │ 服务端渲染了多余的注释节点                                │   │
│  │ 处理: 删除多余节点                                       │   │
│  │                                                                  │
│  │ 客户端需要更多节点                                        │
│  │ 处理: patch(null, vnode) 挂载缺失的节点                  │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                  │
│  场景 4: 使用 data-allow-mismatch 跳过检测                       │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │ <div data-allow-mismatch="children">                   │   │
│  │   <!-- 子节点将不进行严格 hydration -->                  │   │
│  │ </div>                                                  │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

---

## 八、完整示例

### 8.1 SSR + Hydration 完整流程

```javascript
// ================================================================
// 服务端 (Node.js + Express)
// ================================================================
import { createSSRApp } from 'vue'
import { renderToString, pipeToNodeWritable } from '@vue/server-renderer'
import App from './App.vue'
import express from 'express'

const app = express()

// 方式 1: renderToString (同步等待)
app.get('/sync', async (req, res) => {
  const context = { url: req.url }
  const vueApp = createSSRApp({
    render() {
      return h(App, { url: req.url })
    }
  })

  const html = await renderToString(vueApp, context)
  res.send(`<!DOCTYPE html>
<html>
<body>${html}</body>
</html>`)
})

// 方式 2: renderToNodeStream (流式推送)
app.get('/stream', (req, res) => {
  const vueApp = createSSRApp(App)
  res.setHeader('Content-Type', 'text/html')
  pipeToNodeWritable(vueApp, {}, res)
})

// ================================================================
// 客户端
// ================================================================
import { createApp } from 'vue'
import App from './App.vue'

// 注意：客户端使用 createApp，不是 createSSRApp
const app = createApp(App)

// 关键：调用 hydrate 而不是 mount
// 此时 Vue 会"接管"服务端渲染的 DOM
app.mount('#app', true) // 第二个参数 true 表示 hydrate

// ================================================================
// 组件示例 - App.vue
// ================================================================
import { ref, onMounted, inject } from 'vue'

export default {
  setup() {
    const message = ref('Hello SSR')
    const ssrContext = inject('ssrContext', {})

    console.log('SSR Context:', ssrContext.url)

    onMounted(() => {
      // 客户端特有的初始化
      console.log('Component mounted on client')
    })

    return { message }
  },
  template: `<div class="app">{{ message }}</div>`
}
```

### 8.2 SSR Context 完整示例

```javascript
// 服务端
import { renderToString } from '@vue/server-renderer'
import { h, createSSRApp, inject, provide } from 'vue'

const App = {
  setup() {
    // 获取服务端传递的 context
    const ssrContext = inject('ssrContext')
    return {
      userAgent: ssrContext.headers?.['user-agent'],
      pathname: ssrContext.url
    }
  },
  template: `<div>Path: {{ pathname }}, UA: {{ userAgent }}</div>`
}

async function handleRequest(req, res) {
  const context = {
    url: req.url,
    headers: req.headers,
    cookies: req.cookies
  }

  const app = createSSRApp(App)
  const html = await renderToString(app, context)

  res.end(html)
}
```

---

## 九、概念速查表

```
┌─────────────────────────────────────────────────────────────────────┐
│                         SSR/Hydration 概念速查                       │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  【渲染函数】                                                         │
│  ┌──────────────────┬──────────────────────────────────────────┐   │
│  │ renderToString   │ 同步渲染，返回完整 HTML 字符串              │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ renderToStream   │ 流式渲染，边渲染边推送 (已废弃)            │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ renderToNodeStream│ 返回 Node.js Readable Stream             │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ renderToWebStream│ 返回 Web ReadableStream                   │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ pipeToNodeWritable│ 管道到自定义 Node Writable               │   │
│  └──────────────────┴──────────────────────────────────────────┘   │
│                                                                      │
│  【Buffer 机制】                                                      │
│  ┌──────────────────┬──────────────────────────────────────────┐   │
│  │ SSRBuffer        │ 存储渲染结果的数组                         │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ hasAsync         │ 标记是否有异步操作                         │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ unrollBuffer     │ 展开 Buffer 为字符串                      │   │
│  └──────────────────┴──────────────────────────────────────────┘   │
│                                                                      │
│  【Hydration 关键概念】                                               │
│  ┌──────────────────┬──────────────────────────────────────────┐   │
│  │ hydrateNode      │ 比对单个节点                               │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ hydrateElement   │ 比对元素节点                               │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ hydrateFragment  │ 比对 Fragment                             │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ handleMismatch   │ 处理不匹配情况                             │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ MismatchTypes    │ 不匹配类型: TEXT/CHILDREN/CLASS/STYLE     │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ data-allow-mismatch│ 允许特定类型不匹配                       │   │
│  └──────────────────┴──────────────────────────────────────────┘   │
│                                                                      │
│  【编译相关】                                                         │
│  ┌──────────────────┬──────────────────────────────────────────┐   │
│  │ ssrCompile       │ 运行时编译模板为 SSR 渲染函数               │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ ssrRender        │ 编译产物中的渲染函数签名                    │   │
│  └──────────────────┴──────────────────────────────────────────┘   │
│                                                                      │
│  【应用创建】                                                         │
│  ┌──────────────────┬──────────────────────────────────────────┐   │
│  │ createApp        │ 创建客户端应用                              │   │
│  ├──────────────────┼──────────────────────────────────────────┤   │
│  │ createSSRApp     │ 创建 SSR 应用 (行为相同)                   │   │
│  └──────────────────┴──────────────────────────────────────────┘   │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 十、面试题

### Q1: Vue3 SSR 的基本原理是什么？

**参考答案**:
Vue3 SSR 的基本原理是在 Node.js 环境中，将 Vue 组件编译成可以直接生成 HTML 字符串的"服务器渲染函数" (ssrRender)。这个函数接收一个 `push` 回调，将要输出的 HTML 片段逐步推送到一个 Buffer 数组中。renderToString 最终将这些片段拼接成完整的 HTML 字符串返回给客户端。

核心流程:
1. `createSSRApp` 创建应用实例
2. `renderToString` 调用 `renderComponentVNode` 渲染组件
3. 组件的 `ssrRender` 函数被调用，通过 `push` 函数填充 Buffer
4. Buffer 展开后得到完整的 HTML 字符串

### Q2: Hydration 的作用是什么？它是如何工作的？

**参考答案**:
Hydration (水合) 是将 Vue 客户端的响应式系统"附加"到服务端已经渲染好的 DOM 节点上的过程。

工作原理:
1. 客户端创建虚拟 DOM (VNode 树)
2. 遍历 VNode 树，与页面上已存在的真实 DOM 节点逐个比对
3. 为每个 VNode 设置 `vnode.el = 对应的真实 DOM 节点`
4. 绑定事件监听器、指令等
5. 组件执行 `setup()` 建立响应式依赖

关键代码在 `hydrateNode` 函数中，它根据 VNode 类型分发给不同的处理函数。

### Q3: 什么是 Mismatch？Vue 如何处理？

**参考答案**:
Mismatch (不匹配) 是指服务端渲染的 HTML 与客户端 VNode 树不一致的情况。

Mismatch 类型:
- `TEXT`: 文本内容不匹配
- `CHILDREN`: 子节点数量不匹配
- `CLASS`: class 属性不匹配
- `STYLE`: style 属性不匹配
- `ATTRIBUTE`: 其他属性不匹配

处理方式:
1. 在开发模式下输出警告
2. 调用 `handleMismatch` 进行修复:
   - 删除不匹配的节点
   - 使用 `patch(null, vnode)` 挂载正确的节点
3. 通过 `data-allow-mismatch` 属性可以标记允许不匹配的区域

### Q4: renderToString 和 renderToStream 有什么区别？

**参考答案**:

| 特性 | renderToString | renderToStream |
|------|---------------|----------------|
| 返回值 | Promise\<string\> | Readable Stream |
| 输出时机 | 全部渲染完成后一次性返回 | 边渲染边推送 |
| 首字节时间 | 较慢 | 较快 |
| 内存使用 | 需要存储完整字符串 | 较低 |
| 适用场景 | 小页面、简单场景 | 大页面、流式响应 |

```javascript
// renderToString
const html = await renderToString(app) // 等待全部完成

// renderToStream
renderToNodeStream(app).pipe(res) // 边渲染边推送
```

### Q5: SSR Context 是如何传递的？

**参考答案**:
SSR Context 通过 Vue 的依赖注入机制在组件树中传递:

1. **服务端设置**:
```javascript
import { ssrContextKey } from 'vue'

const context = { url: '/path', cookies: '...' }
const app = createSSRApp(App)
app.provide(ssrContextKey, context)
await renderToString(app, context)
```

2. **组件中获取**:
```javascript
import { inject } from 'vue'

export default {
  setup() {
    const ssrContext = inject(ssrContextKey)
    console.log(ssrContext.url)
  }
}
```

Context 的用途:
- 访问请求信息 (URL, headers, cookies)
- 存储 Teleport 内容
- 存储 watcher cleanup 函数
- 异步数据加载状态

---

## 附录: 关键文件索引

| 文件路径 | 说明 |
|---------|------|
| `packages/server-renderer/src/render.ts` | SSR 核心渲染逻辑 |
| `packages/server-renderer/src/renderToString.ts` | 字符串渲染实现 |
| `packages/server-renderer/src/renderToStream.ts` | 流式渲染实现 |
| `packages/server-renderer/src/helpers/ssrCompile.ts` | 运行时模板编译 |
| `packages/runtime-core/src/hydration.ts` | Hydration 核心逻辑 |
