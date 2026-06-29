# Vue3 异步组件与 Suspense 加载机制

## 概述

Vue3 的异步组件和 Suspense 是两个紧密相关的特性，它们共同实现了异步组件的延迟加载和加载状态管理。

### 核心概念

- **异步组件 (Async Component)**: 通过 `defineAsyncComponent()` 创建的组件，组件加载过程是异步的
- **Suspense**: 一个内置组件，用于包裹存在异步依赖的组件树，在异步加载期间显示 fallback 内容
- **异步依赖 (async dependencies)**: 组件的 `setup()` 函数返回 Promise，或者组件是使用 `loader` 加载的异步组件

### 关键特性

1. **加载状态管理**: 支持 `loadingComponent`、`errorComponent`、`delay`、`timeout`
2. **错误重试机制**: 通过 `onError` 回调实现重试逻辑
3. **Suspense 集成**: 异步组件可以由 Suspense 边界控制
4. **Hydration 支持**: 服务端渲染时的异步组件水合支持

---

## 核心流程与状态机

### 异步组件状态机

```
                    ┌─────────────────────────────────────────┐
                    │                                         │
                    ▼                                         │
              ┌──────────┐                                     │
   ┌─────────│  IDLE    │─────────┐                           │
   │         └──────────┘         │                           │
   │                              ▼                           │
   │         ┌───────────────────────────┐                   │
   │         │   LOADING (delay > 0)     │◄──┐                │
   │         │   显示 loadingComponent   │   │                │
   │         └───────────────────────────┘   │ delay 计时器  │
   │                              │            │               │
   │                              ▼            │               │
   │         ┌───────────────────────────┐    │               │
   │         │   LOADING (delay = 0)     │────┘                │
   │         │   立即显示 loading        │                     │
   │         └───────────────────────────┘                    │
   │                              │                           │
   │                              │ loader() Promise         │
   │                              ▼                           │
   │         ┌───────────────────────────┐                   │
   │         │      RESOLVING            │                   │
   │         │   等待 loader 完成        │                   │
   │         └───────────────────────────┘                   │
   │                    │         │                          │
   │         ┌──────────┘         └──────────┐               │
   │         ▼                              ▼               │
   │   ┌──────────┐                   ┌──────────┐            │
   │   │ RESOLVED │                   │  ERROR   │            │
   │   │ 成功加载  │                   │ 加载失败  │            │
   │   └──────────┘                   └──────────┘            │
   │                                         │               │
   │                    ┌────────────────────┘               │
   │                    │                                     │
   │                    ▼                                     │
   │         ┌───────────────────────────┐                   │
   │         │   显示 errorComponent     │◄──┐                │
   │         │   (如果提供)              │   │ onError 回调   │
   │         └───────────────────────────┘   │ 可以触发重试   │
   └─────────────────────────────────────────┘               │
                    │                                         │
                    └─────────────────────────────────────────┘

                          defineAsyncComponent 生命周期
```

### Suspense 渲染流程

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              Suspense 渲染流程                                │
└─────────────────────────────────────────────────────────────────────────────┘

    1. 初始渲染 (n1 == null)
    ─────────────────────────────────────────────────────────────────────────

    ┌────────────────────────────────────────────────────────────────────────┐
    │                        <Suspense> 组件挂载                              │
    │  ┌──────────────────────────────────────────────────────────────────┐   │
    │  │  1. 创建 hiddenContainer (离屏容器)                              │   │
    │  │  2. 创建 SuspenseBoundary 状态对象                              │   │
    │  │  3. patch(ssContent, hiddenContainer)                           │   │
    │  │     └─► 检查 deps 数量 (异步依赖计数)                              │   │
    │  └──────────────────────────────────────────────────────────────────┘   │
    └────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
                    ┌───────────────────────────────────────┐
                    │          deps > 0 ?                    │
                    │   (有异步依赖待解析)                    │
                    └───────────────────────────────────────┘
                           │                    │
                          YES                   NO
                           │                    │
                           ▼                    ▼
            ┌─────────────────────────┐   ┌─────────────────┐
            │  显示 fallback 内容     │   │  立即 resolve() │
            │  触发 onPending 事件    │   │  显示 ssContent │
            │  触发 onFallback 事件   │   └─────────────────┘
            └─────────────────────────┘

    2. 异步依赖解析完成
    ─────────────────────────────────────────────────────────────────────────

    ┌────────────────────────────────────────────────────────────────────────┐
    │                      suspense.resolve() 被调用                         │
    │  ┌──────────────────────────────────────────────────────────────────┐   │
    │  │  1. 触发 onResolve 事件                                           │   │
    │  │  2. 处理 transition (如果 activeBranch 有 out-in 模式)            │   │
    │  │  3. unmount(activeBranch) - 卸载 fallback                         │   │
    │  │  4. move(pendingBranch, container) - 从 hiddenContainer 移出     │   │
    │  │  5. 设置 activeBranch = pendingBranch                             │   │
    │  │  6. 刷新 effects 队列                                             │   │
    │  └──────────────────────────────────────────────────────────────────┘   │
    └────────────────────────────────────────────────────────────────────────┘


    3. 嵌套 Suspense 场景
    ─────────────────────────────────────────────────────────────────────────

        ┌─────────────────────────────────────────┐
        │           Parent Suspense               │
        │  ┌─────────────────────────────────┐    │
        │  │       Child Suspense            │    │
        │  │  ┌─────────────────────────┐   │    │
        │  │  │   Async Component       │   │    │
        │  │  └─────────────────────────┘   │    │
        │  └─────────────────────────────────┘    │
        └─────────────────────────────────────────┘

    当 Child Suspense 的异步依赖解析时:
    - Child Suspense.resolve() 被调用
    - 如果 parentSuspense.suspensible === true
    - parentSuspense.deps-- (递减父级依赖计数)
    - 当 parentSuspense.deps === 0 时，父级也会 resolve()
```

### 异步组件与 Suspense 集成流程

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                      异步组件与 Suspense 集成流程                             │
└─────────────────────────────────────────────────────────────────────────────┘

    父组件渲染
        │
        ▼
    ┌─────────────────────────────────────────────────────────────┐
    │  defineAsyncComponent() 创建包装组件                         │
    │  - 设置 __asyncLoader 加载函数                               │
    │  - 设置 __asyncHydrate 水合策略 (可选)                       │
    └─────────────────────────────────────────────────────────────┘
        │
        ▼
    ┌─────────────────────────────────────────────────────────────┐
    │  setup() 阶段                                               │
    │                                                             │
    │  如果在 Suspense 上下文中 (instance.suspense 存在)          │
    │  且 suspensible === true:                                  │
    │    └─► 返回 load() Promise                                  │
    │        └─► setup 返回一个函数 (渲染函数)                     │
    │                                                             │
    │  否则:                                                      │
    │    └─► 正常同步渲染，通过 ref 控制显示 loading/error         │
    └─────────────────────────────────────────────────────────────┘
        │
        ▼
    ┌─────────────────────────────────────────────────────────────┐
    │  组件实例化时检测到 asyncDep                                │
    │  (renderer.ts 第 1253-1255 行)                             │
    │                                                             │
    │  if (instance.asyncDep) {                                  │
    │    parentSuspense.registerDep(instance, ...)               │
    │  }                                                         │
    └─────────────────────────────────────────────────────────────┘
        │
        ▼
    ┌─────────────────────────────────────────────────────────────┐
    │  registerDep() - 注册到 Suspense 边界                       │
    │  (Suspense.ts 第 713-778 行)                               │
    │                                                             │
    │  1. suspense.deps++ (增加依赖计数)                          │
    │  2. 设置 asyncDep.catch() 处理错误                          │
    │  3. 设置 asyncDep.then() 处理成功:                          │
    │     - 调用 handleSetupResult()                             │
    │     - 调用 setupRenderEffect()                             │
    │     - suspense.deps-- (递减计数)                            │
    │     - if deps === 0: suspense.resolve()                     │
    └─────────────────────────────────────────────────────────────┘
```

---

## 完整示例

### 示例 1: 基础异步组件

```javascript
import { defineAsyncComponent } from 'vue'

// 基础用法 - 传入 loader 函数
const AsyncFoo = defineAsyncComponent(() => import('./Foo.vue'))

// 完整配置
const AsyncFoo = defineAsyncComponent({
  loader: () => import('./Foo.vue'),
  loadingComponent: () => h('div', '加载中...'),
  errorComponent: (props) => h('div', props.error.message),
  delay: 200,        // 延迟显示 loadingComponent (ms)
  timeout: 3000,     // 超时时间 (ms), undefined 表示永不超时
  suspensible: true,  // 是否可被父级 Suspense 控制
  onError: (error, retry, fail, attempts) => {
    console.error(`加载失败, 尝试次数: ${attempts}`)
    // 可以选择重试或放弃
    if (attempts < 3) {
      retry()
    } else {
      fail()
    }
  }
})
```

### 示例 2: Suspense 基础用法

```vue
<template>
  <Suspense>
    <!-- 主要内容 - 异步加载的组件 -->
    <template #default>
      <AsyncComponent />
    </template>

    <!-- fallback - 加载时显示的内容 -->
    <template #fallback>
      <div>加载中，请稍候...</div>
    </template>
  </Suspense>
</template>

<script setup>
import { defineAsyncComponent } from 'vue'
import ErrorBoundary from './ErrorBoundary.vue'

const AsyncComponent = defineAsyncComponent({
  loader: () => import('./HeavyComponent.vue'),
  loadingComponent: {
    render() {
      return h(ErrorBoundary, null, {
        default: () => h('div', '加载中...')
      })
    }
  }
})
</script>
```

### 示例 3: 带 Transition 的 Suspense

```vue
<template>
  <Suspense>
    <template #default>
      <Transition name="fade">
        <AsyncList />
      </Transition>
    </template>
    <template #fallback>
      <Transition name="fade">
        <div class="loading-skeleton">
          <div v-for="i in 5" :key="i" class="skeleton-item" />
        </div>
      </Transition>
    </template>
  </Suspense>
</template>

<style>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
```

### 示例 4: 嵌套 Suspense

```vue
<template>
  <Suspense>
    <template #default>
      <ParentComponent />
    </template>
    <template #fallback>
      <GlobalLoading />
    </template>
  </Suspense>
</template>

<!-- ParentComponent.vue -->
<template>
  <div>
    <h1>Parent</h1>
    <!-- 独立的 Suspense 边界 -->
    <Suspense>
      <template #default>
        <ChildAsyncComponent />
      </template>
      <template #fallback>
        <ChildLoading />
      </template>
    </Suspense>
  </div>
</template>
```

### 示例 5: async setup() 与 Suspense

```vue
<script setup>
// 组件自己的 setup() 返回 Promise
const userData = fetch('/api/user').then(r => r.json())

// 这个组件会被 Suspense 等待
</script>

<template>
  <div>
    <h1>{{ userData.name }}</h1>
    <Suspense>
      <template #default>
        <AsyncComments />
      </template>
      <template #fallback>
        <CommentsSkeleton />
      </template>
    </Suspense>
  </div>
</template>
```

---

## 核心源码解析

### 1. defineAsyncComponent 实现

**文件**: `/vue3-source/packages/runtime-core/src/apiAsyncComponent.ts`

```typescript
// 第 48-68 行: defineAsyncComponent 核心函数
/*@__NO_SIDE_EFFECTS__*/
export function defineAsyncComponent<
  T extends Component = { new (): ComponentPublicInstance },
>(
  source: AsyncComponentLoader<T> | AsyncComponentOptions<T>
): T {
  // 1. 标准化配置
  if (isFunction(source)) {
    source = { loader: source }
  }

  const {
    loader,
    loadingComponent,
    errorComponent,
    delay = 200,
    hydrate: hydrateStrategy,
    timeout,
    suspensible = true,
    onError: userOnError,
  } = source

  // 2. 状态变量
  let pendingRequest: Promise<ConcreteComponent> | null = null
  let resolvedComp: ConcreteComponent | undefined
  let retries = 0

  // 第 76-118 行: load() 函数 - 核心加载逻辑
  const load = (): Promise<ConcreteComponent> => {
    let thisRequest: Promise<ConcreteComponent>
    return (
      pendingRequest ||
      (thisRequest = pendingRequest =
        loader()
          // 错误处理
          .catch(err => {
            err = err instanceof Error ? err : new Error(String(err))
            if (userOnError) {
              // 用户自定义错误处理
              return new Promise((resolve, reject) => {
                const userRetry = () => resolve(retry())
                const userFail = () => reject(err)
                userOnError(err, userRetry, userFail, retries + 1)
              })
            } else {
              throw err
            }
          })
          // 解析 ES Module
          .then((comp: any) => {
            if (thisRequest !== pendingRequest && pendingRequest) {
              return pendingRequest
            }
            // 处理 __esModule 默认导出
            if (comp && (comp.__esModule || comp[Symbol.toStringTag] === 'Module')) {
              comp = comp.default
            }
            resolvedComp = comp
            return comp
          })
      )
    )
  }

  // 第 120-267 行: 返回包装组件
  return defineComponent({
    name: 'AsyncComponentWrapper',

    __asyncLoader: load,  // 暴露加载器

    // 第 125-156 行: SSR 水合支持
    __asyncHydrate(el, instance, hydrate) {
      let patched = false
      ;(instance.bu || (instance.bu = [])).push(() => (patched = true))
      const performHydrate = () => {
        if (patched) {
          // 组件在水合完成前已被更新，跳过水合
          return
        }
        hydrate()
      }
      const doHydrate = hydrateStrategy
        ? () => {
            const teardown = hydrateStrategy(performHydrate, cb =>
              forEachElement(el, cb),
            )
            if (teardown) {
              (instance.bum || (instance.bum = [])).push(teardown)
            }
          }
        : performHydrate

      if (resolvedComp) {
        doHydrate()
      } else {
        // 等待加载完成后水合
        load().then(() => !instance.isUnmounted && doHydrate())
      }
    },

    get __asyncResolved() {
      return resolvedComp
    },

    // 第 162-266 行: setup 逻辑
    setup() {
      const instance = currentInstance!
      markAsyncBoundary(instance)  // 标记为异步边界

      // 已解析 - 直接返回渲染函数
      if (resolvedComp) {
        return () => createInnerComp(resolvedComp!, instance)
      }

      // 第 181-198 行: Suspense 控制路径
      // 如果在 Suspense 上下文中，返回 Promise 让 Suspense 控制
      if (
        (__FEATURE_SUSPENSE__ && suspensible && instance.suspense) ||
        (__SSR__ && isInSSRComponentSetup)
      ) {
        return load()
          .then(comp => () => createInnerComp(comp, instance))
          .catch(err => {
            onError(err)
            return () =>
              errorComponent
                ? createVNode(errorComponent as ConcreteComponent, { error: err })
                : null
          })
      }

      // 第 200-265 行: 非 Suspense 控制路径 - 自己管理状态
      const loaded = ref(false)
      const error = ref()
      const delayed = ref(!!delay)

      let timeoutTimer: ReturnType<typeof setTimeout> | undefined
      let delayTimer: ReturnType<typeof setTimeout> | undefined

      // 清理定时器
      onUnmounted(() => {
        if (timeoutTimer != null) clearTimeout(timeoutTimer)
        if (delayTimer != null) clearTimeout(delayTimer)
      })

      // delay 逻辑
      if (delay) {
        delayTimer = setTimeout(() => {
          if (instance.isUnmounted) return
          delayed.value = false  // delay 后才显示 loading
        }, delay)
      }

      // timeout 逻辑
      if (timeout != null) {
        timeoutTimer = setTimeout(() => {
          if (instance.isUnmounted) return
          if (!loaded.value && !error.value) {
            const err = new Error(`Async component timed out after ${timeout}ms.`)
            onError(err)
            error.value = err
          }
        }, timeout)
      }

      // 开始加载
      load()
        .then(() => {
          if (instance.isUnmounted) return
          loaded.value = true
          // 如果父组件是 KeepAlive，强制更新以使用加载后的组件名
          if (instance.parent && isKeepAlive(instance.parent.vnode)) {
            instance.parent.update()
          }
        })
        .catch(err => {
          if (instance.isUnmounted) {
            pendingRequest = null
            return
          }
          onError(err)
          error.value = err
        })

      // 第 252-265 行: 渲染函数 - 根据状态返回不同 VNode
      return () => {
        if (loaded.value && resolvedComp) {
          return createInnerComp(resolvedComp, instance)
        } else if (error.value && errorComponent) {
          return createVNode(errorComponent, { error: error.value })
        } else if (loadingComponent && !delayed.value) {
          return createInnerComp(loadingComponent as ConcreteComponent, instance)
        }
      }
    },
  }) as T
}
```

### 2. Suspense 实现

**文件**: `/vue3-source/packages/runtime-core/src/components/Suspense.ts`

#### Suspense 组件类型定义

```typescript
// 第 40-55 行: Suspense Props 定义
export interface SuspenseProps {
  onResolve?: () => void      // 异步依赖全部解析完成时调用
  onPending?: () => void      // 进入 pending 状态时调用
  onFallback?: () => void     // 显示 fallback 内容时调用
  timeout?: string | number   // 切换到 fallback 的超时时间
  suspensible?: boolean      // 是否可被父级 Suspense 捕获
}

// 第 70-136 行: Suspense 组件实现
export const SuspenseImpl = {
  name: 'Suspense',
  __isSuspense: true,  // 标记为 Suspense 组件

  // 第 77-133 行: process 方法 - 挂载或更新 Suspense
  process(
    n1: VNode | null,
    n2: VNode,
    container: RendererElement,
    anchor: RendererNode | null,
    parentComponent: ComponentInternalInstance | null,
    parentSuspense: SuspenseBoundary | null,
    namespace: ElementNamespace,
    slotScopeIds: string[] | null,
    optimized: boolean,
    rendererInternals: RendererInternals,
  ): void {
    if (n1 == null) {
      // 首次挂载
      mountSuspense(/* ... */)
    } else {
      // 更新
      patchSuspense(/* ... */)
    }
  },

  hydrate: hydrateSuspense as typeof hydrateSuspense,
  normalize: normalizeSuspenseChildren as typeof normalizeSuspenseChildren,
}
```

#### mountSuspense - 首次挂载

```typescript
// 第 162-225 行: mountSuspense 函数
function mountSuspense(
  vnode: VNode,
  container: RendererElement,
  anchor: RendererNode | null,
  parentComponent: ComponentInternalInstance | null,
  parentSuspense: SuspenseBoundary | null,
  namespace: ElementNamespace,
  slotScopeIds: string[] | null,
  optimized: boolean,
  rendererInternals: RendererInternals,
) {
  const { p: patch, o: { createElement } } = rendererInternals

  // 1. 创建离屏容器
  const hiddenContainer = createElement('div')

  // 2. 创建 SuspenseBoundary 状态对象
  const suspense = (vnode.suspense = createSuspenseBoundary(
    vnode,
    parentSuspense,
    parentComponent,
    container,
    hiddenContainer,
    anchor,
    namespace,
    slotScopeIds,
    optimized,
    rendererInternals,
  ))

  // 3. 在离屏容器中挂载内容
  patch(
    null,
    (suspense.pendingBranch = vnode.ssContent!),  // #default 插槽内容
    hiddenContainer,
    null,
    parentComponent,
    suspense,  // 传递 suspense 上下文
    namespace,
    slotScopeIds,
  )

  // 4. 检查是否有异步依赖
  if (suspense.deps > 0) {
    // 有异步依赖 - 显示 fallback
    triggerEvent(vnode, 'onPending')
    triggerEvent(vnode, 'onFallback')

    // 挂载 fallback 内容
    patch(
      null,
      vnode.ssFallback!,
      container,
      anchor,
      parentComponent,
      null,  // fallback 树不会有 suspense 上下文
      namespace,
      slotScopeIds,
    )
    setActiveBranch(suspense, vnode.ssFallback!)
  } else {
    // 没有异步依赖 - 立即解析
    suspense.resolve(false, true)
  }
}
```

#### createSuspenseBoundary - 创建 Suspense 边界状态

```typescript
// 第 457-802 行: createSuspenseBoundary 函数
function createSuspenseBoundary(
  vnode: VNode,
  parentSuspense: SuspenseBoundary | null,
  parentComponent: ComponentInternalInstance | null,
  container: RendererElement,
  hiddenContainer: RendererElement,
  anchor: RendererNode | null,
  namespace: ElementNamespace,
  slotScopeIds: string[] | null,
  optimized: boolean,
  rendererInternals: RendererInternals,
  isHydrating = false,
): SuspenseBoundary {
  // ...

  // 计算超时时间
  const timeout = vnode.props ? toNumber(vnode.props.timeout) : undefined

  const suspense: SuspenseBoundary = {
    vnode,
    parent: parentSuspense,
    parentComponent,
    namespace,
    container,
    hiddenContainer,
    deps: 0,                      // 异步依赖计数
    pendingId: suspenseId++,     // 唯一 ID，用于识别
    timeout: typeof timeout === 'number' ? timeout : -1,
    activeBranch: null,           // 当前显示的分支
    isFallbackMountPending: false,
    pendingBranch: null,          // 等待解析的内容
    isInFallback: !isHydrating,
    isHydrating,
    isUnmounted: false,
    effects: [],                   // 缓冲的副作用

    // 第 523-648 行: resolve 方法 - 解析 Suspense
    resolve(resume = false, sync = false) {
      // ...
      const {
        vnode,
        activeBranch,
        pendingBranch,
        pendingId,
        effects,
        parentComponent,
        container,
        isInFallback,
      } = suspense

      // 处理 transition
      let delayEnter: boolean | null = false
      if (suspense.isHydrating) {
        suspense.isHydrating = false
      } else if (!resume) {
        delayEnter =
          activeBranch &&
          pendingBranch!.transition &&
          pendingBranch!.transition.mode === 'out-in'
        // ...
      }

      // 卸载当前活动分支
      if (activeBranch && !suspense.isFallbackMountPending) {
        unmount(activeBranch, parentComponent, suspense, true)
      }

      // 移动内容到主容器
      if (!delayEnter) {
        move(pendingBranch!, container, anchor, MoveType.ENTER)
      }

      suspense.isFallbackMountPending = false
      setActiveBranch(suspense, pendingBranch!)
      suspense.pendingBranch = null
      suspense.isInFallback = false

      // 刷新缓冲的 effects
      // 检查是否有未解析的父级 Suspense
      let parent = suspense.parent
      let hasUnresolvedAncestor = false
      while (parent) {
        if (parent.pendingBranch) {
          parent.effects.push(...effects)
          hasUnresolvedAncestor = true
          break
        }
        parent = parent.parent
      }
      if (!hasUnresolvedAncestor && !delayEnter) {
        queuePostFlushCb(effects)
      }
      suspense.effects = []

      // 通知父级 Suspense
      if (isSuspensible) {
        if (
          parentSuspense &&
          parentSuspense.pendingBranch &&
          parentSuspenseId === parentSuspense.pendingId
        ) {
          parentSuspense.deps--
          if (parentSuspense.deps === 0 && !sync) {
            parentSuspense.resolve()
          }
        }
      }

      // 触发 onResolve 事件
      triggerEvent(vnode, 'onResolve')
    },

    // 第 650-701 行: fallback 方法 - 显示 fallback 内容
    fallback(fallbackVNode) {
      if (!suspense.pendingBranch) {
        return
      }

      triggerEvent(vnode, 'onFallback')

      const anchor = next(activeBranch!)
      const mountFallback = () => {
        suspense.isFallbackMountPending = false
        if (!suspense.isInFallback) {
          return
        }
        // 挂载 fallback 内容
        patch(
          null,
          fallbackVNode,
          container,
          anchor,
          parentComponent,
          null,
          namespace,
          slotScopeIds,
          optimized,
        )
        setActiveBranch(suspense, fallbackVNode)
      }

      // 处理 out-in transition
      const delayEnter =
        fallbackVNode.transition && fallbackVNode.transition.mode === 'out-in'
      if (delayEnter) {
        suspense.isFallbackMountPending = true
        activeBranch!.transition!.afterLeave = mountFallback
      }
      suspense.isInFallback = true

      // 卸载当前分支
      unmount(
        activeBranch!,
        parentComponent,
        null,
        true,
      )

      if (!delayEnter) {
        mountFallback()
      }
    },

    // 第 713-778 行: registerDep - 注册异步依赖
    registerDep(instance, setupRenderEffect, optimized) {
      const isInPendingSuspense = !!suspense.pendingBranch
      if (isInPendingSuspense) {
        suspense.deps++  // 增加依赖计数
      }

      const hydratedEl = instance.vnode.el

      // 设置 Promise 错误处理
      instance
        .asyncDep!.catch(err => {
          handleError(err, instance, ErrorCodes.SETUP_FUNCTION)
        })
        .then(asyncSetupResult => {
          // 检查组件是否已卸载或 Suspense 已改变
          if (
            instance.isUnmounted ||
            suspense.isUnmounted ||
            suspense.pendingId !== instance.suspenseId
          ) {
            return
          }

          unsetCurrentInstance()

          // 标记为已解析
          instance.asyncResolved = true

          handleSetupResult(instance, asyncSetupResult, false)

          // 恢复 el 引用
          if (hydratedEl) {
            vnode.el = hydratedEl
          }

          const placeholder = !hydratedEl && instance.subTree.el

          // 挂载组件的渲染效果
          setupRenderEffect(
            instance,
            vnode,
            parentNode(hydratedEl || instance.subTree.el!)!,
            hydratedEl ? null : next(instance.subTree),
            suspense,
            namespace,
            optimized,
          )

          // 清理 placeholder
          if (placeholder) {
            vnode.placeholder = null
            remove(placeholder)
          }

          updateHOCHostEl(instance, vnode.el)

          // 递减依赖计数并检查是否全部解析
          if (isInPendingSuspense && --suspense.deps === 0) {
            suspense.resolve()
          }
        })
    },

    // ...
  }

  return suspense
}
```

#### registerDep - 注册异步组件依赖

```typescript
// 第 713-778 行: registerDep 方法详解
registerDep(instance, setupRenderEffect, optimized) {
  // 1. 判断是否在 pending 状态的 Suspense 中
  const isInPendingSuspense = !!suspense.pendingBranch
  if (isInPendingSuspense) {
    suspense.deps++  // 依赖计数 +1
  }

  const hydratedEl = instance.vnode.el

  // 2. 设置错误处理
  instance
    .asyncDep!.catch(err => {
      handleError(err, instance, ErrorCodes.SETUP_FUNCTION)
    })
    .then(asyncSetupResult => {
      // 3. 检查组件是否仍然有效
      //    - 组件未被卸载
      //    - Suspense 未被卸载
      //    - suspenseId 未变化 (说明 Suspense 未切换分支)
      if (
        instance.isUnmounted ||
        suspense.isUnmounted ||
        suspense.pendingId !== instance.suspenseId
      ) {
        return
      }

      // 清除当前实例引用
      unsetCurrentInstance()

      // 标记为已解析
      instance.asyncResolved = true
      const { vnode } = instance

      // 4. 处理 setup 结果
      handleSetupResult(instance, asyncSetupResult, false)

      // 5. 恢复元素引用
      if (hydratedEl) {
        vnode.el = hydratedEl
      }

      // 6. 创建渲染效果
      setupRenderEffect(
        instance,
        vnode,
        parentNode(hydratedEl || instance.subTree.el!)!,
        hydratedEl ? null : next(instance.subTree),
        suspense,    // 传入 suspense 上下文
        namespace,
        optimized,
      )

      // 7. 清理 placeholder 并更新 HOC host el
      if (placeholder) {
        vnode.placeholder = null
        remove(placeholder)
      }
      updateHOCHostEl(instance, vnode.el)

      // 8. 递减依赖计数，如果为 0 则解析 Suspense
      if (isInPendingSuspense && --suspense.deps === 0) {
        suspense.resolve()
      }
    })
}
```

### 3. Renderer 中的异步组件处理

**文件**: `/vue3-source/packages/runtime-core/src/renderer.ts`

```typescript
// 第 1251-1274 行: 组件挂载时检查 asyncDep
if (__FEATURE_SUSPENSE__ && instance.asyncDep) {
  parentSuspense &&
    parentSuspense.registerDep(instance, setupRenderEffect, optimized)

  // 如果不是 hydration，创建一个 Comment 节点作为 placeholder
  if (!initialVNode.el) {
    const placeholder = (instance.subTree = createVNode(Comment))
    processCommentNode(null, placeholder, container!, anchor)
    initialVNode.placeholder = placeholder.el
  }
} else {
  // 同步组件 - 正常挂载
  setupRenderEffect(
    instance,
    initialVNode,
    container,
    anchor,
    parentSuspense,
    namespace,
    optimized,
  )
}

// 第 1282-1300 行: 组件更新时处理异步组件
const updateComponent = (n1: VNode, n2: VNode, optimized: boolean) => {
  const instance = (n2.component = n1.component)!
  if (shouldUpdateComponent(n1, n2, optimized)) {
    if (
      __FEATURE_SUSPENSE__ &&
      instance.asyncDep &&
      !instance.asyncResolved
    ) {
      // 异步组件仍在 pending - 只更新 props 和 slots
      // 因为组件的 reactive effect 尚未设置
      updateComponentPreRender(instance, n2, optimized)
      return
    }
    // 正常更新
    instance.next = n2
    instance.update()
  }
}
```

### 4. Component 实例上的异步相关属性

**文件**: `/vue3-source/packages/runtime-core/src/component.ts`

```typescript
// 第 504-517 行: ComponentInternalInstance 上的 Suspense 相关属性
export interface ComponentInternalInstance {
  // ...
  /**
   * suspense related
   */
  suspense: SuspenseBoundary | null

  /**
   * suspense pending batch id
   */
  suspenseId: number

  @internal
  asyncDep: Promise<any> | null

  @internal
  asyncResolved: boolean
  // ...
}

// 第 678-680 行: 实例创建时初始化
suspenseId: suspense ? suspense.pendingId : 0,
asyncDep: null,
asyncResolved: false,
```

---

## Suspense 事件钩子详解

| 事件 | 触发时机 | 源码位置 |
|------|---------|----------|
| `onPending` | 首次挂载时检测到有异步依赖 | `Suspense.ts:206` |
| `onFallback` | 显示 fallback 内容时 | `Suspense.ts:207` |
| `onResolve` | 所有异步依赖解析完成时 | `Suspense.ts:647` |

```typescript
// 第 152-160 行: 事件触发函数
function triggerEvent(
  vnode: VNode,
  name: 'onResolve' | 'onPending' | 'onFallback',
) {
  const eventListener = vnode.props && vnode.props[name]
  if (isFunction(eventListener)) {
    eventListener()
  }
}
```

---

## 与动态导入 (dynamic import) 的区别

| 特性 | defineAsyncComponent | dynamic import |
|------|----------------------|----------------|
| **加载触发时机** | 组件首次渲染时 | 可以手动控制 |
| **状态管理** | 内置 loading/error/timeout | 需要手动实现 |
| **Suspense 集成** | 原生支持 | 需要包装 |
| **重试机制** | 内置 onError 回调 | 需要手动实现 |
| **ESM 默认导出** | 自动处理 `__esModule` | 需要手动处理 |
| **SSR Hydration** | 支持 `__asyncHydrate` | 需要额外配置 |

### 为什么需要 defineAsyncComponent 而不是直接用 dynamic import?

```javascript
// 直接使用 dynamic import - 需要手动处理所有状态
const Foo = () => import('./Foo.vue')

// defineAsyncComponent - 自动处理完整生命周期
const AsyncFoo = defineAsyncComponent(() => import('./Foo.vue'))
// 自动获得:
// - loadingComponent 支持
// - errorComponent 支持
// - timeout 支持
// - retry 支持
// - Suspense 集成
```

---

## 概念快速参考

### defineAsyncComponent 选项

```typescript
interface AsyncComponentOptions<T = any> {
  loader: AsyncComponentLoader<T>           // 必需：加载函数
  loadingComponent?: Component              // 加载中显示的组件
  errorComponent?: Component                // 错误时显示的组件
  delay?: number                            // 延迟显示 loading (默认 200ms)
  timeout?: number                         // 超时时间 (ms)
  suspensible?: boolean                    // 是否可被父 Suspense 控制 (默认 true)
  hydrate?: HydrationStrategy              // SSR 水合策略
  onError?: (                            // 错误回调
    error: Error,
    retry: () => void,                    // 重试函数
    fail: () => void,                     // 放弃函数
    attempts: number                      // 当前尝试次数
  ) => any
}
```

### Suspense Props

```typescript
interface SuspenseProps {
  onResolve?: () => void       // 解析完成回调
  onPending?: () => void       // 进入 pending 状态回调
  onFallback?: () => void      // 显示 fallback 回调
  timeout?: string | number   // 切换到 fallback 的超时
  suspensible?: boolean       // 允许被父级 Suspense 捕获
}
```

### SuspenseBoundary 核心属性

```typescript
interface SuspenseBoundary {
  vnode: VNode                          // Suspense VNode
  parent: SuspenseBoundary | null       // 父级 Suspense
  parentComponent: ComponentInternalInstance | null
  container: RendererElement           // 主容器
  hiddenContainer: RendererElement     // 离屏容器
  activeBranch: VNode | null           // 当前显示的分支
  pendingBranch: VNode | null          // 等待解析的分支
  deps: number                         // 异步依赖计数
  pendingId: number                    // 当前 pending ID
  timeout: number                     // 超时时间
  isInFallback: boolean               // 是否显示 fallback
  isHydrating: boolean               // 是否在水合中
  effects: Function[]                 // 缓冲的副作用
}
```

---

## 面试题

### 1. Vue3 中异步组件的加载过程是怎样的？

**答案**:

1. **创建阶段**: `defineAsyncComponent()` 创建一个包装组件，设置 `__asyncLoader` 加载函数
2. **首次渲染**: 包装组件的 `setup()` 被调用
3. **Suspense 判断**:
   - 如果在 Suspense 上下文中 (`instance.suspense` 存在) 且 `suspensible === true`，`setup()` 返回 Promise，由 Suspense 控制加载流程
   - 否则，`setup()` 同步返回渲染函数，通过 `ref` 控制状态
4. **组件挂载**: 在 `renderer.ts` 中检测到 `instance.asyncDep`，调用 `parentSuspense.registerDep()`
5. **依赖注册**: `registerDep()` 中增加 `suspense.deps` 计数，设置 Promise 的 `.then()` 和 `.catch()` 处理
6. **状态转换**: 加载成功 → 递减 deps → `deps === 0` 时调用 `suspense.resolve()` → 切换显示内容

### 2. Suspense 的 fallback 内容何时显示？

**答案**:

1. **首次挂载时有异步依赖**: `mountSuspense()` 函数中，当 `suspense.deps > 0` 时立即显示 fallback
2. **超时切换**: `patchSuspense()` 中，如果设置了 `timeout` 且超时后仍未解析，调用 `suspense.fallback()`
3. **组件切换**: 当 `pendingBranch` 和 `activeBranch` 类型不同时（旧组件被替换为新组件），如果仍在加载中，显示 fallback

```typescript
// Suspense.ts:407-417
const { timeout, pendingId } = suspense
if (timeout > 0) {
  setTimeout(() => {
    if (suspense.pendingId === pendingId) {
      suspense.fallback(newFallback)
    }
  }, timeout)
} else if (timeout === 0) {
  suspense.fallback(newFallback)
}
```

### 3. `suspensible` 选项的作用是什么？

**答案**:

`suspensible` 控制当前 Suspense 边界是否可以被父级 Suspense 捕获。

```typescript
// Suspense.ts:490-497
const isSuspensible = isVNodeSuspensible(vnode)
if (isSuspensible) {
  if (parentSuspense && parentSuspense.pendingBranch) {
    parentSuspenseId = parentSuspense.pendingId
    parentSuspense.deps++  // 父级 Suspense 的依赖计数增加
  }
}
```

**行为**:
- `suspensible: true`: 当前 Suspense 的异步依赖会向上传播到父级 Suspense
- `suspensible: false` (默认): 当前 Suspense 独立管理自己的异步依赖，不影响父级

**应用场景**: 嵌套异步组件时，内层 Suspense 完成后可以触发外层 Suspense 的切换（过渡动画）

### 4. async setup() 和异步组件有什么区别？

**答案**:

| 方面 | async setup() | 异步组件 |
|------|---------------|----------|
| **声明方式** | `setup()` 返回 Promise | `defineAsyncComponent()` |
| **加载触发** | 组件渲染时自动开始 | 同左 |
| **Suspense 控制** | 必须包裹在 Suspense 中 | 默认可被 Suspense 控制 |
| **状态管理** | 自己处理 | 内置 loading/error/timeout |
| **使用场景** | 数据获取等 | 代码分割、延迟加载 |

```typescript
// async setup() - 必须配合 Suspense
<script setup>
const data = await fetch('/api/data')  // async setup
</script>

// 异步组件 - 独立的状态管理
const AsyncData = defineAsyncComponent({
  loader: () => fetch('/api/data').then(r => r.json()),
  loadingComponent: () => <Loading />,
  errorComponent: () => <Error />
})
```

### 5. Suspense 如何处理嵌套场景？

**答案**:

**嵌套结构**:
```
Parent Suspense
├── Async Component A
│   └── Child Suspense
│       └── Async Component B
```

**处理流程**:

1. **Child Suspense** 检测到 `Async Component B` 异步加载，`deps = 1`
2. **Parent Suspense** 检测到 `Async Component A` 异步加载，`deps = 1`
3. 如果 Child Suspense 设置了 `suspensible: true`，则：
   - `parentSuspense.deps++` (父级依赖计数增加)
   - Child Suspense 的 `parentSuspenseId` 记录下来
4. 当 B 加载完成：
   - Child Suspense `deps--` → `deps = 0` → `Child Suspense.resolve()`
5. 当 A 加载完成：
   - Parent Suspense `deps--` → `deps = 0` → `Parent Suspense.resolve()`
6. 解析时会检查父级 Suspense 状态，如果父级 `deps === 0` 也会触发解析

```typescript
// Suspense.ts:633-644
// resolve 中向上传播
if (isSuspensible) {
  if (
    parentSuspense &&
    parentSuspense.pendingBranch &&
    parentSuspenseId === parentSuspense.pendingId
  ) {
    parentSuspense.deps--
    if (parentSuspense.deps === 0 && !sync) {
      parentSuspense.resolve()
    }
  }
}
```
