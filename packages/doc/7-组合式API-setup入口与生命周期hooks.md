# 组合式 API：setup 入口与生命周期 hooks

> 深度等级：🌲 深入 | 适合面试冲刺、源码研究

## 一、概述

组合式 API（Composition API）是 Vue 3 最重要的新特性，允许在 setup() 函数中以更灵活的方式组织逻辑。setup() 是 Vue 3 组件的入口函数，在 created 之前同步执行，负责初始化响应式状态、注册生命周期钩子、创建作用域。

```
组件实例创建
    ↓
setupComponent()
    ↓
setupStatefulComponent()
    ↓
setup() 函数（同步执行，在 created 之前）
    ↓
handleSetupResult() — 处理返回值
    ↓
finishComponentSetup() — 完成组件设置
```

**setup() 可以返回两种内容**：
- 返回一个对象：对象的属性会被代理到组件实例上（类似 data）
- 返回一个函数：该函数作为 render 函数（替代 template）

---

## 二、核心流程

### 2.1 setupComponent 完整流程

```
setupComponent(instance)
    │
    ├── initProps(instance, props)       ← 初始化 props
    ├── initSlots(instance, children)    ← 初始化插槽
    │
    └── setupStatefulComponent(instance)
            │
            ├── 创建 render proxy (new Proxy)
            │
            ├── 调用 setup(props, setupContext)
            │        │
            │        ├── setup 返回 Promise? → 异步 setup
            │        │
            │        └── handleSetupResult(instance, result)
            │                 │
            │                 ├── 返回函数? → instance.render = fn
            │                 │
            │                 ├── 返回对象? → instance.setupState = proxyRefs(result)
            │                 │
            │                 └── finishComponentSetup(instance)
            │                          │
            │                          ├── 处理 template / compileOptions
            │                          └── 创建 render effect
```

### 2.2 setup() 执行细节

```
setup(props, setupContext)
    │
    ├── pauseTracking()        ← 暂停依赖追踪
    │
    ├── createSetupContext()  ← 创建 setup 上下文（当 setup.length > 1 时）
    │
    ├── setCurrentInstance(instance)  ← 设置当前实例
    │
    ├── callWithErrorHandling(setup, props, setupContext)
    │        │
    │        └── 执行用户写的 setup() 函数
    │
    ├── resetCurrentInstance()  ← 重置当前实例
    │
    └── handleSetupResult(instance, result)
```

### 2.3 生命周期钩子注册流程

```
onMounted(() => { ... })
    ↓
createHook(LifecycleHooks.MOUNTED)(callback)
    ↓
injectHook(LifecycleHooks.MOUNTED, callback, currentInstance)
    ↓
将 callback 包装成 __weh（with error handling）后
    push 到 instance[LifecycleHooks.MOUNTED] 数组
```

---

## 三、完整示例

### 示例 1：setup 返回对象

```javascript
import { ref, reactive, onMounted } from 'vue'

export default {
  setup() {
    const count = ref(0)
    const state = reactive({ name: 'vue' })

    // 暴露给模板
    onMounted(() => {
      console.log('mounted!')
    })

    // 返回对象 → 属性代理到组件实例
    return {
      count,
      state,
      increment: () => count.value++
    }
  }
}

// 模板中使用：
// <button @click="increment">{{ count }}</button>
// <div>{{ state.name }}</div>
```

### 示例 2：setup 返回 render 函数

```javascript
import { ref, h } from 'vue'

export default {
  setup() {
    const count = ref(0)

    // 返回 render 函数 → 替代 template
    return () => h('div', [
      h('span', `Count: ${count.value}`),
      h('button', { onClick: () => count.value++ }, 'Add')
    ])
  }
}
```

### 示例 3：setup 接收 setupContext

```javascript
export default {
  setup(props, { refs, slots, emit, attrs, expose }) {
    // props - 响应式 props
    // attrs - 非响应式的 attrs
    // slots - 插槽
    // emit - 发射事件
    // expose - 暴露公共属性（defineExpose）

    const msg = ref('hello')

    // defineExpose 替代 expose
    expose({ msg })

    return () => h('div', msg.value)
  }
}
```

---

## 四、关键源码解析

### 4.1 setupComponent

**源码** `component.ts:809-927`：

```typescript
export function setupComponent(instance: ComponentInternalInstance, isSSR = false) {
  const { props, children } = instance.vnode

  // 初始化 props 和 slots
  initProps(instance, props, isStateful, isSSR)
  initSlots(instance, children, optimized || isSSR)

  // 调用 setup()
  const setupResult = isStateful
    ? setupStatefulComponent(instance, isSSR)
    : undefined

  return setupResult
}
```

### 4.2 setupStatefulComponent

**源码** `component.ts:829-927`：

```typescript
function setupStatefulComponent(instance: ComponentInternalInstance, isSSR: boolean) {
  // 1. 创建 render proxy
  instance.proxy = new Proxy(instance.ctx, PublicInstanceProxyHandlers)

  // 2. 调用 setup()
  const { setup } = Component
  if (setup) {
    const setupContext = setup.length > 1
      ? createSetupContext(instance)   // setup(props, ctx) 有两个参数
      : null

    const reset = setCurrentInstance(instance)
    const setupResult = callWithErrorHandling(
      setup,
      instance,
      ErrorCodes.SETUP_FUNCTION,
      [
        shallowReadonly(instance.props),  // props（只读）
        setupContext,                     // setup 上下文
      ],
    )
    reset()

    // 3. 处理 setup 返回值
    handleSetupResult(instance, setupResult, isSSR)
  } else {
    finishComponentSetup(instance, isSSR)
  }
}
```

### 4.3 handleSetupResult

**源码** `component.ts:929-967`：

```typescript
export function handleSetupResult(instance, setupResult, isSSR): void {
  if (isFunction(setupResult)) {
    // setup 返回 render 函数
    instance.render = setupResult
  } else if (isObject(setupResult)) {
    // setup 返回对象 → 代理到组件实例
    instance.setupState = proxyRefs(setupResult)
  }

  // 完成组件设置（处理 template 等）
  finishComponentSetup(instance, isSSR)
}
```

### 4.4 生命周期钩子创建工厂

**源码** `apiLifecycle.ts:66-94`：

```typescript
const createHook = (lifecycle: LifecycleHooks) =>
  (hook: Function, target = currentInstance) => {
    // SSR 环境下跳过（除了 SERVER_PREFETCH）
    if (!isInSSRComponentSetup || lifecycle === LifecycleHooks.SERVER_PREFETCH) {
      injectHook(lifecycle, hook, target)
    }
  }

export const onBeforeMount = createHook(LifecycleHooks.BEFORE_MOUNT)
export const onMounted = createHook(LifecycleHooks.MOUNTED)
export const onBeforeUpdate = createHook(LifecycleHooks.BEFORE_UPDATE)
export const onUpdated = createHook(LifecycleHooks.UPDATED)
export const onBeforeUnmount = createHook(LifecycleHooks.BEFORE_UNMOUNT)
export const onUnmounted = createHook(LifecycleHooks.UNMOUNTED)
```

### 4.5 injectHook

**源码** `apiLifecycle.ts:20-63`：

```typescript
export function injectHook(
  type: LifecycleHooks,
  hook: Function & { __weh?: Function },
  target: ComponentInternalInstance = currentInstance,
  prepend = false,
): Function | undefined {
  if (target) {
    const hooks = target[type] || (target[type] = [])

    // 包装错误处理：__weh = "with error handling"
    const wrappedHook = hook.__weh || (hook.__weh = (...args) => {
      pauseTracking()
      const reset = setCurrentInstance(target)
      const res = callWithAsyncErrorHandling(hook, target, type, args)
      reset()
      resetTracking()
      return res
    })

    if (prepend) hooks.unshift(wrappedHook)
    else hooks.push(wrappedHook)

    return wrappedHook
  } else if (__DEV__) {
    warn(`${apiName} is called when there is no active component instance.`)
  }
}
```

### 4.6 EffectScope

**源码** `effectScope.ts:6-80`：

```typescript
export class EffectScope {
  private _active = true
  effects: ReactiveEffect[] = []
  cleanups: (() => void)[] = []
  parent?: EffectScope
  scopes?: EffectScope[]

  constructor(public detached = false) {
    // 非 detached 时，加入当前活跃的 scope
    if (!detached && activeEffectScope) {
      this.parent = activeEffectScope
      activeEffectScope.scopes!.push(this)
    }
  }

  get active(): boolean { return this._active }

  pause(): void {
    if (this._active) {
      this._isPaused = true
      // 暂停所有子 scope 和 effects
      this.scopes?.forEach(s => s.pause())
      this.effects.forEach(e => e.pause())
    }
  }
}
```

---

## 五、关键概念速查

| 概念 | 含义 | 源码位置 |
|------|------|----------|
| `setupComponent` | 组件设置入口函数 | `component.ts:809` |
| `setupStatefulComponent` | 有状态组件 setup 执行 | `component.ts:829` |
| `handleSetupResult` | 处理 setup 返回值 | `component.ts:929` |
| `getCurrentInstance` | 获取当前组件实例 | `component.ts:720` |
| `createHook` | 生命周期钩子工厂函数 | `apiLifecycle.ts:66` |
| `injectHook` | 注册生命周期钩子 | `apiLifecycle.ts:20` |
| `EffectScope` | 响应式作用域，管理 effect 生命周期 | `effectScope.ts:6` |
| `setupContext` | setup 的第二个参数（当 setup.length > 1） | `component.ts:870` |
| `setupState` | setup 返回的对象，代理到组件实例 | `component.ts:955` |
| `instance.render` | setup 返回的 render 函数 | `component.ts:941` |

---

## 六、高频面试题（5 道）

### Q1：setup 是在什么时候执行的？比 created 更早吗？

**答案要点**：
- setup 在 created 之前同步执行
- setup 没有 this 上下文（this 是组件代理）
- setup 在 props 解析之后、组件实例完全创建之前执行

**详细解释**：

```
组件创建顺序：
1. createComponentInstance() — 创建实例
2. setupComponent() — 入口
   ├── initProps()
   ├── initSlots()
   └── setupStatefulComponent()
         ├── setup() ← 在这里执行（比 created 更早）
         └── handleSetupResult()
              └── finishComponentSetup()
                    └── 触发 created 生命周期

setup() 执行时：props 已解析，data/computed/methods 尚未合并
```

源码位置：`component.ts:809-927`

---

### Q2：为什么推荐使用 ref/reactive 而不是 this.xxx？

**答案要点**：
- ref/reactive 明确声明响应式，this.xxx 隐式
- 组合式 API 更好地支持 TypeScript 类型推导
- 逻辑复用更容易（composables）
- 更好的 tree-shaking

**详细解释**：

```typescript
// Options API — 响应式分散在 data/props/computed/methods
export default {
  data() { return { count: 0 } },
  computed: { double() { return this.count * 2 } },
  methods: { increment() { this.count++ } }
}

// Composition API — 逻辑内聚
export default {
  setup() {
    const count = ref(0)           // 响应式一目了然
    const double = computed(() => count.value * 2)
    const increment = () => count.value++

    return { count, double, increment }
  }
}
```

组合式 API 的逻辑复用（composables）：

```typescript
// useCount.js
export function useCount() {
  const count = ref(0)
  const double = computed(() => count.value * 2)
  return { count, double, increment: () => count.value++ }
}

// 使用
setup() {
  const { count, double, increment } = useCount()
  return { count, double, increment }
}
```

---

### Q3：生命周期钩子是如何注册和调用的？

**答案要点**：
- onMounted/onUpdated 等调用 injectHook
- injectHook 将回调包装后存入 instance[LifecycleHooks.XXX]
- 回调在组件渲染过程中被遍历调用

**详细解释**：

```typescript
// 注册
onMounted(() => console.log('mounted'))
// ↓
// createHook(LifecycleHooks.MOUNTED)(callback)
// ↓
// injectHook(LifecycleHooks.MOUNTED, callback, currentInstance)
// ↓
// currentInstance[LifecycleHooks.MOUNTED] = [wrappedCallback]

// 调用时机（renderer.ts 中）
// mountComponent → setupRenderEffect
// → BEFORE_MOUNT → 遍历 instance[BEFORE_MOUNT] 调用
// → renderComponentRoot()
// → MOUNTED → 遍历 instance[MOUNTED] 调用
```

源码位置：`apiLifecycle.ts:20-94`

---

### Q4：setup 返回对象和返回函数的区别？

**答案要点**：
- 返回对象：属性代理到组件实例（类似 data）
- 返回函数：该函数作为组件的 render 函数（替代 template）

**详细解释**：

```typescript
// 返回对象
setup() {
  const msg = ref('hello')
  return { msg }  // → this.msg 可访问
}

// 使用 template 时，返回对象的属性自动暴露给模板

// 返回函数
setup() {
  const msg = ref('hello')
  return () => h('div', msg.value)  // render 函数
}

// setup 返回的 render 函数会替换组件的 template
// 此时不能同时使用 template
```

源码位置：`component.ts:934-966`

---

### Q5：getCurrentInstance 什么时候可以使用？

**答案要点**：
- 在 setup() 执行期间同步可用
- 在生命周期钩子中可用
- 在 errorCaptured hook 中可用
- 在 async setup 的 await 之后不可用

**详细解释**：

```typescript
// ✅ 正确用法
setup() {
  const instance = getCurrentInstance()
  console.log(instance.type)  // 组件定义

  onMounted(() => {
    const instance = getCurrentInstance()  // ✅ 可用
  })
}

// ❌ 错误用法
setup() {
  fetch('/api').then(() => {
    const instance = getCurrentInstance()  // ❌ undefined（已离开 setup 上下文）
  })

  someAsyncOperation().then(() => {
    const instance = getCurrentInstance()  // ❌ undefined
  })
}

// ✅ async setup 中在 await 之前注册
async setup() {
  onMounted(() => {})  // ✅ await 之前注册的钩子可用
  await fetch('/api')
  // await 之后的 onMounted 会警告
}
```

源码位置：`component.ts:720`，`apiLifecycle.ts:20-63`

---

## 七、总结

setup() 是 Vue 3 组件的真正入口：

```
setupComponent()
    ↓
setupStatefulComponent()
    ├── 创建 render proxy
    └── setup() 执行
          ├── 返回对象 → setupState（暴露给模板）
          ├── 返回函数 → render 函数
          └── 生命周期钩子注册 → instance[LifecycleHook]
```

- setup() 在 created 之前同步执行
- 生命周期钩子通过 injectHook 注册到组件实例
- getCurrentInstance() 在 setup 期间和生命周期钩子中可用
- EffectScope 管理响应式副作用的生命周期
- 组合式 API 提供了更好的逻辑复用（composables）和类型安全
