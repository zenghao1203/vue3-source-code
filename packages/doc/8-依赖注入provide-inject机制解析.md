# Vue3 依赖注入 provide/inject 机制解析

## 概述

`provide/inject` 是 Vue3 提供的一种**依赖注入**机制，用于在组件树中进行跨层级数据传递。它是 **控制反转（IoC）** 的一种实现，使得深层嵌套的子组件无需通过层层 props 传递即可获取父组件提供的数据。

### 核心特性

- **运行时机制**：无编译时代码生成，纯运行时实现
- **原型链查找**：通过原型链实现父链遍历，O(1) 查找效率
- **类型安全**：支持 `InjectionKey<T>` 提供完整的类型推导
- **响应式**：提供的数据是响应式的，变更后自动更新

---

## 为什么需要 provide/inject

### Props 逐层传递的问题（Prop Drilling）

```
App
└── Parent
    └── Child
        └── GrandChild
            └── DeepComponent  ← 只想用 theme 这个数据
```

如果用 props 逐层传递：
```typescript
// App.vue
<Parent :theme="theme" />

// Parent.vue
<Child :theme="theme" />

// Child.vue
<GrandChild :theme="theme" />

// GrandChild.vue
<DeepComponent :theme="theme" />

// DeepComponent.vue
const props = defineProps<{ theme: string }>()
// 终于用到 theme 了
```

**问题**：中间每个组件都需要声明并传递 `theme`，即使它们根本不使用这个数据。

### provide/inject 解决方案

```
App (provide: theme)
└── Parent
    └── Child
        └── GrandChild
            └── DeepComponent (inject: theme)  ← 直接获取，无需中间层传递
```

中间组件完全不感知 `theme` 的存在，实现了真正的**关注点分离**。

---

## 核心流程与 ASCII 图解

### provide/inject 查找流程

```
┌─────────────────────────────────────────────────────────────────┐
│                        组件实例树                                 │
└─────────────────────────────────────────────────────────────────┘

    parent.provides
         │
         ▼
┌─────────────────┐      ┌─────────────────┐      ┌─────────────────┐
│   Root App      │      │    Parent       │      │    Child        │
│                 │      │                 │      │                 │
│  provides: {    │      │  provides: {    │      │  provides: {    │
│    theme: 'dark'│      │    theme: ... ──┼──────┼──→ (继承自爷爷)  │
│    ...          │      │    count: 1     │      │    count: 1     │
│  }              │      │  }              │      │  }              │
│                 │      │                 │      │                 │
│  inject() 查找:  │      │  inject() 查找: │      │  inject() 查找: │
│  1. provides    │      │  1. provides    │      │  1. provides    │
│  2. 找不到 →    │      │  2. 找不到 →    │      │  2. 找到了!     │
│     parent.provides      │     parent.provides      │                 │
└─────────────────┘      └─────────────────┘      └─────────────────┘
                              │
                              │ parentProvides (原型链)
                              ▼
                    ┌─────────────────┐
                    │   GrandParent   │
                    │                 │
                    │  provides: {    │
                    │    theme: 'dark'│  ← 找到!
                    │    count: 1     │
                    │  }              │
                    └─────────────────┘
```

### provides 原型链结构

```
┌──────────────────────────────────────────────────────────────────┐
│                        provides 原型链                            │
└──────────────────────────────────────────────────────────────────┘

Component Instance
┌────────────────────────────────────────────────────────────┐
│  this.provides = Object.create(parent.provides)            │
│                                                            │
│     ┌────────────────────────────────────────────┐         │
│     │         当前组件的 provides                 │ ← own property
│     │  ┌────────────────────────────────────┐   │         │
│     │  │  count: 2 (自己的)                  │   │         │
│     │  │  localData: 'xxx'                  │   │         │
│     │  └────────────────────────────────────┘   │         │
│     │              ▲                             │         │
│     │              │ [[Prototype]]               │         │
│     │  ┌───────────┴────────────────────────┐   │         │
│     │  │        parent.provides (原型)       │   │ ← 父组件
│     │  │  ┌──────────────────────────────┐  │   │         │
│     │  │  │  theme: 'dark'               │  │   │         │
│     │  │  │  userInfo: {...}             │  │   │         │
│     │  │  └──────────────────────────────┘  │   │         │
│     │  └────────────────────────────────────┘   │         │
│     └────────────────────────────────────────────┘         │
└────────────────────────────────────────────────────────────┘

当 inject('theme') 时:
  1. 先在当前 provides 查找 → 没有
  2. 沿着原型链向上查找 → 找到 theme: 'dark'
  3. 返回结果
```

### provide 调用时机

```
setup()
  │
  ├── setup() 执行
  │     │
  │     └── const instance = getCurrentInstance()  → 设置 currentInstance
  │           │
  │           └── provide('theme', 'dark')
  │                 │
  │                 └── currentInstance.provides[key] = value
  │
  └── setup() 结束
        │
        └── currentInstance = null  (恢复原状)
```

### inject 完整查找流程

```
inject('theme')
    │
    ▼
┌─────────────────────────────────────────────────────────────┐
│ 1. 获取 currentInstance                                    │
│    const instance = getCurrentInstance()                   │
└─────────────────────────────────────────────────────────────┘
    │
    ▼
┌─────────────────────────────────────────────────────────────┐
│ 2. 确定 provides 来源                                       │
│                                                             │
│    if (currentApp) {                                        │
│        provides = currentApp._context.provides             │
│    } else if (instance) {                                   │
│        if (instance.parent == null || instance.ce) {        │
│            // 根组件 → 从 appContext 获取                   │
│            provides = instance.vnode.appContext.provides   │
│        } else {                                             │
│            // 普通组件 → 使用父组件的 provides              │
│            provides = instance.parent.provides             │
│        }                                                    │
│    }                                                        │
└─────────────────────────────────────────────────────────────┘
    │
    ▼
┌─────────────────────────────────────────────────────────────┐
│ 3. 查找 injection                                           │
│                                                             │
│    if (key in provides) {                                   │
│        // 通过原型链查找，返回找到的第一个值                  │
│        return provides[key]                                 │
│    } else if (arguments.length > 1) {                       │
│        // 有默认值，返回默认值                               │
│        return defaultValue                                  │
│    } else {                                                 │
│        // 开发环境警告                                       │
│        warn(`injection "${String(key)}" not found.`)        │
│    }                                                        │
└─────────────────────────────────────────────────────────────┘
```

---

## 完整使用示例

### 1. 基础用法

```typescript
// 父组件
import { provide, ref } from 'vue'

export default {
  setup() {
    const theme = ref('dark')
    provide('theme', theme)  // 提供响应式数据

    return { theme }
  }
}
```

```typescript
// 子组件
import { inject } from 'vue'

export default {
  setup() {
    const theme = inject('theme')  // 注入

    return { theme }
  }
}
```

### 2. 使用 Symbol 作为 Key（类型安全）

```typescript
// symbols.ts
import type { InjectionKey } from 'vue'

// 定义带类型的 Symbol key
export const ThemeKey: InjectionKey<string> = Symbol('theme')
export const UserKey: InjectionKey<{ name: string; age: number }> = Symbol('user')
```

```typescript
// 父组件
import { provide } from 'vue'
import { ThemeKey, UserKey } from './symbols'

export default {
  setup() {
    provide(ThemeKey, 'dark')
    provide(UserKey, { name: '张三', age: 25 })
  }
}
```

```typescript
// 子组件
import { inject } from 'vue'
import { ThemeKey, UserKey } from './symbols'

export default {
  setup() {
    // 完全类型安全，TS 自动推导类型为 string
    const theme = inject(ThemeKey)

    // 类型为 { name: string; age: number }
    const user = inject(UserKey)

    return { theme, user }
  }
}
```

### 3. 默认值

```typescript
import { inject } from 'vue'

export default {
  setup() {
    // 没有找到时使用默认值 'light'
    const theme = inject('theme', 'light')

    // 默认值是工厂函数（当需要动态计算默认值时）
    const count = inject('count', () => computeDefault(), true)

    return { theme, count }
  }
}
```

### 4. 访问父组件提供的值（fromParent）

```typescript
import { inject, isRef } from 'vue'

export default {
  setup() {
    // 获取父组件提供的 count
    const parentCount = inject('count', null)

    // 判断注入的值是否是响应式的
    if (parentCount && isRef(parentCount)) {
      parentCount.value += 1  // 修改会影响父组件
    }

    return {}
  }
}
```

### 5. 在应用级别 provide

```typescript
import { createApp } from 'vue'

const app = createApp(App)

// 在 app 级别提供
app.provide('appVersion', '1.0.0')

// 任意组件都可以 inject
app.mount('#app')
```

```typescript
// 任意组件
const version = inject('appVersion')  // '1.0.0'
```

---

## 核心源码逐行分析

### 源码文件

- `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/apiInject.ts`
- `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/component.ts` (line 643, 368-371)

---

### 1. InjectionKey 类型定义

**文件**: `apiInject.ts` 第 6-8 行

```typescript
interface InjectionConstraint<T> {}

export type InjectionKey<T> = symbol & InjectionConstraint<T>
```

**解析**：
- `InjectionKey<T>` 是一个交叉类型：`symbol & InjectionConstraint<T>`
- `InjectionConstraint<T>` 是空接口，仅用于携带泛型信息
- 交叉类型确保 key 既是 symbol，又能携带类型 T
- 使用 `symbol` 而非 `string` 是为了**避免命名冲突**

---

### 2. provide 函数实现

**文件**: `apiInject.ts` 第 10-34 行

```typescript
export function provide<T, K = InjectionKey<T> | string | number>(
  key: K,
  value: K extends InjectionKey<infer V> ? V : T,
): void {
  // ========== 开发环境校验 ==========
  if (__DEV__) {
    // 只能在 setup() 中调用
    if (!currentInstance || currentInstance.isMounted) {
      warn(`provide() can only be used inside setup().`)
    }
  }

  // ========== 核心逻辑 ==========
  if (currentInstance) {
    let provides = currentInstance.provides

    // 获取父组件的 provides（用于构建原型链）
    const parentProvides =
      currentInstance.parent && currentInstance.parent.provides

    // 当 current provides 和 parent provides 相同时，
    // 说明还没有创建自己的 provides，需要基于 parent 创建
    if (parentProvides === provides) {
      // 创建以 parent provides 为原型的对象
      // 这是实现"查找父链"的关键！
      provides = currentInstance.provides = Object.create(parentProvides)
    }

    // 将值存入自己的 provides 中
    // TS 不允许用 symbol 作为索引类型，所以强制转换为 string
    provides[key as string] = value
  }
}
```

**关键设计**：

1. **第 20 行**：`let provides = currentInstance.provides` - 获取当前组件的 provides

2. **第 26-27 行**：获取父组件的 provides

3. **第 28-30 行**：核心逻辑 - 原型链构建
   ```typescript
   if (parentProvides === provides) {
     provides = currentInstance.provides = Object.create(parentProvides)
   }
   ```
   - 首次 `provide` 调用时，`currentInstance.provides === parent.provides`（继承自构造）
   - 此时创建新的 provides 对象，以 parent.provides 为原型
   - 后续 `provide` 调用时，`provides !== parentProvides`，直接写入

4. **第 32 行**：`provides[key as string] = value` - 存入自己的 provides

---

### 3. inject 函数实现

**文件**: `apiInject.ts` 第 36-85 行

```typescript
// 重载声明 1：无默认值
export function inject<T>(key: InjectionKey<T> | string): T | undefined

// 重载声明 2：默认值，非工厂函数
export function inject<T>(
  key: InjectionKey<T> | string,
  defaultValue: T,
  treatDefaultAsFactory?: false,
): T

// 重载声明 3：默认值是工厂函数
export function inject<T>(
  key: InjectionKey<T> | string,
  defaultValue: T | (() => T),
  treatDefaultAsFactory: true,
): T

// 实际实现
export function inject(
  key: InjectionKey<any> | string,
  defaultValue?: unknown,
  treatDefaultAsFactory = false,
) {
  // 获取当前组件实例（用于 setup 上下文）
  const instance = getCurrentInstance()

  // 支持在 app.runWithContext() 中调用
  if (instance || currentApp) {
    let provides = currentApp
      ? currentApp._context.provides
      : instance
        ? instance.parent == null || instance.ce
          ? instance.vnode.appContext && instance.vnode.appContext.provides
          : instance.parent.provides
        : undefined

    // 查找 injection
    if (provides && (key as string | symbol) in provides) {
      return provides[key as string]
    } else if (arguments.length > 1) {
      // 有默认值
      return treatDefaultAsFactory && isFunction(defaultValue)
        ? defaultValue.call(instance && instance.proxy)  // 工厂函数形式
        : defaultValue
    } else if (__DEV__) {
      warn(`injection "${String(key)}" not found.`)
    }
  } else if (__DEV__) {
    warn(`inject() can only be used inside setup() or functional components.`)
  }
}
```

**查找策略详解**：

1. **第 64-70 行**：确定 provides 来源
   ```typescript
   let provides = currentApp
     ? currentApp._context.provides
     : instance
       ? instance.parent == null || instance.ce
         ? instance.vnode.appContext && instance.vnode.appContext.provides
         : instance.parent.provides
       : undefined
   ```
   - `currentApp` 存在 → 使用 app 级别的 provides
   - `instance.parent == null` → 根组件，从 appContext 获取
   - `instance.ce` → 自定义元素，从 appContext 获取
   - 其他情况 → 使用 `instance.parent.provides`

2. **第 72-74 行**：通过 `in` 操作符查找
   - `in` 操作符会**查找原型链**，所以能自动找到父组件提供的值

3. **第 76-78 行**：处理默认值
   - `treatDefaultAsFactory = true` 时，`defaultValue` 被当作工厂函数调用
   - 工厂函数的 `this` 绑定到组件的 proxy

---

### 4. 组件实例的 provides 初始化

**文件**: `component.ts` 第 643 行

```typescript
provides: parent ? parent.provides : Object.create(appContext.provides),
```

**解析**：
- 组件实例创建时，初始化 `provides`
- 如果有 `parent`，直接继承父组件的 `provides`（同一个引用）
- 如果没有 `parent`（根组件），创建以 `appContext.provides` 为原型的对象

**效果**：
```
Root App
  provides: appContext.provides 原型链

Child (parent = Root App)
  provides: parent.provides (即 Root App 的 provides)
  第一次 provide 时 → Object.create(parent.provides)

GrandChild (parent = Child)
  provides: parent.provides (即 Child 的 provides)
  第一次 provide 时 → Object.create(parent.provides)
```

---

### 5. provides 属性声明

**文件**: `component.ts` 第 368-371 行

```typescript
/**
 * Object containing values this component provides for its descendants
 * @internal
 */
provides: Data
```

**解析**：
- `provides` 是组件实例的公开属性
- 类型为 `Data`，即普通的键值对象
- 标记为 `@internal`，表示内部使用

---

## 与 props 的核心区别

| 特性 | provide/inject | props |
|------|----------------|-------|
| **编译支持** | 无，纯运行时 | 有，编译时可生成优化代码 |
| **类型推导** | 需要 `InjectionKey<T>` | 自动推导 |
| **数据方向** | 父 → 后代（不限层级） | 父 → 子（单层） |
| **响应式** | 响应式（ref/reactive） | 响应式 |
| **默认值** | 手动指定 | 声明式 `default` |
| **校验** | 无 | 有 `type`、`validator` |
| **用法** | 声明式 | 模板中使用 |

---

## 概念速查表

| 概念 | 说明 |
|------|------|
| `InjectionKey<T>` | 带类型的 Symbol，用于类型安全的 injection |
| `provide(key, value)` | 在当前组件的 provides 中存储值 |
| `inject(key)` | 从父链的 provides 中查找值 |
| `inject(key, default)` | 找不到时使用默认值 |
| `treatDefaultAsFactory` | 为 `true` 时，默认值会被当作工厂函数调用 |
| `hasInjectionContext()` | 检查当前是否可以使用 inject() |
| 原型链查找 | `in` 操作符会遍历原型链，实现父链查找 |
| app.provide() | 在应用级别提供，整个应用可用 |

---

## 面试题

### 1. provide/inject 的查找原理是什么？

**答案**：provide/inject 通过**原型链**实现父链查找。每个组件的 `provides` 对象是以父组件 `provides` 为原型创建的。当调用 `inject(key)` 时，使用 `key in provides` 操作符查找，该操作符会遍历整个原型链，直到找到对应的 key 或到达原型链末端（`Object.create(null)`）。

### 2. 为什么推荐使用 Symbol 作为 inject 的 key？

**答案**：主要有三个原因：
1. **避免命名冲突**：Symbol 是唯一的，不会与其他组件或第三方库的 key 冲突
2. **类型安全**：配合 `InjectionKey<T>` 可以获得完整的类型推导
3. **隐蔽性**：Symbol key 不会出现在枚举或 `Object.keys()` 中，对外不可见

### 3. provide 和 inject 是响应式的吗？

**答案**：provide/inject 本身不是响应式机制，但**提供的值可以是响应式的**。当你 `provide('count', ref(1))` 时，inject 得到的是 ref 对象，对 ref 的访问和修改都是响应式的。但如果直接 `provide('count', 1)`，则是非响应式的。

### 4. inject 的默认值为什么需要工厂函数？

**答案**：当默认值需要**动态计算**时（如访问其他响应式数据、调用函数），使用工厂函数可以避免默认值被多个组件共享。如果直接传入对象或数组，所有组件会共享同一个引用，导致意外的状态共享。

```typescript
// 错误：所有组件共享同一个数组
const list = inject('list', [])

// 正确：每个组件调用工厂函数获得独立的数组
const list = inject('list', () => [], true)
```

### 5. 根组件的 provides 从哪里来？

**答案**：根组件的 `provides` 来自 `appContext.provides`。当创建应用时：
```typescript
// 在 createApp 中
appInstance.provides = Object.create(appContext.provides)
```
根组件的 provides 原型链指向 `appContext.provides`，而 `appContext.provides` 初始为空对象。这就是 `app.provide()` 能被所有组件访问的原因。

---

## 总结

Vue3 的 provide/inject 机制通过**原型链继承**实现了高效的父链查找，避免了 props drilling 的问题。核心设计：

1. **存储**：每个组件的 `provides` 以父组件 `provides` 为原型
2. **查找**：使用 `in` 操作符遍历原型链
3. **类型安全**：通过 `InjectionKey<T>` 和 Symbol key 实现
4. **默认值**：支持工厂函数形式避免状态共享

这套机制简洁而强大，是 Vue 组件化设计中不可或缺的一环。