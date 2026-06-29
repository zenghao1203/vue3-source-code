# ref 与 computed 的实现原理

> 深度等级：🌲 深入 | 适合面试冲刺、源码研究

## 一、概述

ref 和 computed 是 Vue 3 响应式系统的核心 API。ref 创建一个响应式引用，computed 基于响应式数据创建派生值。两者都依赖 Dep 依赖追踪系统和 Link 连接机制，实现"数据变化 → 自动更新"的响应式闭环。

```
ref(0)                    ──→  RefImpl { _value, dep: Dep }
computed(() => x * 2)    ──→  ComputedRefImpl { fn, dep, _value }
                                    ↑
                                    │
                    ┌────────────────┴────────────────┐
                    │     Dep 依赖追踪系统              │
                    │   track() 建立依赖映射            │
                    │   trigger() 触发更新通知          │
                    └──────────────────────────────────┘
```

---

## 二、核心流程

### 2.1 响应式系统整体架构

```
┌─────────────────────────────────────────────────────────────┐
│                         写入操作                             │
│  ref.value = 1  ──→  RefImpl.set  ──→  dep.trigger()      │
│                                                      ↓      │
│                                    ┌───────────────────┐    │
│                                    │  Dep.notify()      │    │
│                                    │  遍历 subs 链表    │    │
│                                    │  通知所有订阅者     │    │
│                                    └───────────────────┘    │
└─────────────────────────────────────────────────────────────┘
                              ▲
                              │
┌─────────────────────────────────────────────────────────────┐
│                         读取操作                             │
│  ref.value      ──→  RefImpl.get  ──→  dep.track()        │
│                                                      ↓      │
│                                    ┌───────────────────┐    │
│                                    │  建立 Link 连接     │    │
│                                    │  activeEffect ↔ Dep│    │
│                                    └───────────────────┘    │
└─────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                       targetMap (WeakMap)                    │
│  WeakMap<target, Map<key, Dep>>                              │
│     └── 存储所有响应式对象的依赖关系                           │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 ref 的读写流程

**写入流程（set）**：

```
ref.value = 1
    ↓
RefImpl.set(value)
    ↓
hasChanged(newValue, oldValue)? ──→ No  ──→ 直接返回
    │
    └──→ Yes
            ↓
        _rawValue = newValue
        _value = toReactive(newValue)
            ↓
        dep.trigger()
            └──→ Dep.notify() ──→ 遍历 subs ──→ 触发 effect
```

**读取流程（get）**：

```
ref.value
    ↓
RefImpl.get()
    ↓
dep.track()  ──→ 在 targetMap 中建立映射
    ↓
return this._value
```

### 2.3 computed 的惰性求值流程

```
访问 computed.value
    │
    ├──→ 第一次访问
    │        ↓
    │    dep.track()  ──→ 追踪"谁在访问这个 computed"
    │        ↓
    │    refreshComputed(this)
    │        ↓
    │    flags = DIRTY  ──→ 标记为脏
    │        ↓
    │    activeSub = computed
    │        ↓
    │    执行 fn() ──→ 访问响应式数据 ──→ 建立 computed ↔ dep 的 Link
    │        ↓
    │    _value = fn() 的结果
    │        ↓
    │    flags = EVALUATED，清除 DIRTY
    │
    └──→ 后续访问（依赖未变）
             ↓
         refreshComputed(this)
             ↓
         flags 未标记 DIRTY + globalVersion 未变
             ↓
         直接返回缓存的 _value ✓
```

---

## 三、完整示例

### 示例 1：ref 基本用法

```javascript
const count = ref(0)

// 读取 count.value
// → RefImpl.get()
// → dep.track() 建立映射
// → return 0

// 写入 count.value = 1
// → RefImpl.set(1)
// → hasChanged(1, 0)? Yes
// → _rawValue = 1, _value = 1
// → dep.trigger()
// → Dep.notify() → 遍历 subs → 触发所有订阅的 effect
```

### 示例 2：computed 求值与缓存

```javascript
const count = ref(0)
const double = computed(() => count.value * 2)

// 第一次访问 double.value
// → computed.dep.track()
// → refreshComputed(computed)
// → activeSub = computed
// → 执行 fn() → count.value → count.dep.track()
// → 建立 Link：computed.deps ↔ count.dep
// → _value = 0, flags = DIRTY | EVALUATED

// 第二次访问 double.value
// → refreshComputed(computed)
// → DIRTY 未设置 + globalVersion 未变
// → 直接返回 _value = 0 ✓（缓存命中）

// count.value = 1
// → count.dep.trigger() → count.dep.version++
// → count.dep.notify() → computed.notify()
// → computed.flags |= DIRTY
// → computed.dep.trigger() → 通知订阅 double 的 effect

// 第三次访问 double.value
// → refreshComputed(computed)
// → DIRTY 已设置 → 重新执行 fn()
// → 返回 _value = 2
```

### 示例 3：computed 的 Link 连接

```
targetMap 结构：

count.dep (version=1)
  └── subs: Link(computed)

computed.dep (version=1)
  └── subs: Link(effect)
  └── deps: Link(count.dep)
```

当 count 变化时，通知链路：`count.dep → computed.notify() → computed.dep → effect`

---

## 四、关键源码解析

### 4.1 RefImpl 类

**源码** `ref.ts:114-165`：

```typescript
class RefImpl<T = any> {
  _value: T           // 响应式值（对象会被 toReactive 包装）
  _rawValue: T       // 原始值（用于 hasChanged 比较）

  dep: Dep = new Dep()

  constructor(value: T, isShallow: boolean) {
    // 深响应式：转原始值存 _rawValue，转响应式存 _value
    this._rawValue = isShallow ? value : toRaw(value)
    this._value = isShallow ? value : toReactive(value)
  }

  get value() {
    this.dep.track()    // ← 读取时追踪依赖
    return this._value
  }

  set value(newValue) {
    const oldValue = this._rawValue
    const useDirectValue =
      this[ReactiveFlags.IS_SHALLOW] ||
      isShallow(newValue) ||
      isReadonly(newValue)
    newValue = useDirectValue ? newValue : toRaw(newValue)

    if (hasChanged(newValue, oldValue)) {
      this._rawValue = newValue
      this._value = useDirectValue ? newValue : toReactive(newValue)
      this.dep.trigger()  // ← 变化时触发更新
    }
  }
}
```

**设计要点**：
- `_value` vs `_rawValue`：区分响应式值和原始值，hasChanged 基于原始值比较
- `_rawValue` 在 isShallow 时直接存储新值，不做 toRaw 转换

### 4.2 Dep 类

**源码** `dep.ts:67-205`：

```typescript
class Dep {
  version = 0              // 每次 trigger 时递增，用于判断是否变化
  activeLink?: Link        // 当前活跃的 Link
  subs?: Link              // 链表头：所有订阅此 dep 的 subscriber

  track(): Link | undefined {
    if (!activeSub) return  // 无活跃 subscriber，不追踪

    // 创建或复用 Link：activeSub ↔ this.dep
    let link = this.activeLink
    if (link === undefined || link.sub !== activeSub) {
      link = new Link(activeSub, this)  // ← 创建新 Link
      // 加入 activeSub.deps 链表
      // 加入 dep.subs 链表
    }
    return link
  }

  trigger(): void {
    this.version++           // 版本号 +1
    globalVersion++           // 全局版本号 +1（computed 缓存快速路径）
    this.notify()            // 通知所有订阅者
  }

  notify(): void {
    // 批量通知
    for (let link = this.subs; link; link = link.prevSub) {
      if (link.sub.notify()) {    // 如果返回 true，是 computed
        // computed 通知完后，继续通知它的订阅者
        ;(link.sub as ComputedRefImpl).dep.notify()
      }
    }
  }
}
```

### 4.3 Link 类

**源码** `dep.ts:32-62`：

```typescript
class Link {
  version: number  // 同步 dep.version，用于判断依赖是否变化

  // 双向链表指针
  nextDep?: Link
  prevDep?: Link
  nextSub?: Link
  prevSub?: Link

  constructor(
    public sub: Subscriber,  // Effect 或 Computed
    public dep: Dep,
  ) {
    this.version = dep.version
  }
}
```

**作用**：Dep 和 Subscriber 之间的多对多连接，通过双向链表实现高效遍历。

```
activeEffect.deps 链表：
Link1(prevDep=null) → Link2(prevDep=Link1) → Link3(prevDep=Link2)

dep.subs 链表：
Link1(prevSub=null) ← Link2(prevSub=Link1) ← Link3(prevSub=Link2)
```

### 4.4 ComputedRefImpl 类

**源码** `computed.ts:47-154`：

```typescript
class ComputedRefImpl<T = any> implements Subscriber {
  _value: any = undefined
  dep: Dep = new Dep(this)   // 注意：传入 this，Dep 知道自己是 computed 的 dep
  flags = EffectFlags.DIRTY   // 初始为 DIRTY，需要首次求值
  deps?: Link = undefined     // computed 追踪的依赖链表
  globalVersion = globalVersion - 1  // 用于快速判断是否需要重算

  get value(): T {
    this.dep.track()        // 追踪"谁访问了这个 computed"
    refreshComputed(this)   // ← 核心：惰性求值 + 缓存
    return this._value
  }

  notify(): true | void {
    this.flags |= EffectFlags.DIRTY  // 标记为脏
    if (activeSub !== this) {
      batch(this, true)
      return true  // 返回 true 表示是 computed，需继续通知
    }
  }
}
```

### 4.5 refreshComputed（惰性求值核心）

**源码** `effect.ts:376-430`：

```typescript
export function refreshComputed(computed: ComputedRefImpl): undefined {
  // 快速路径：有订阅者 + 未标记 DIRTY + 全局版本未变 → 命中缓存
  if (
    computed.flags & EffectFlags.TRACKING &&
    !(computed.flags & EffectFlags.DIRTY) &&
    computed.globalVersion === globalVersion
  ) {
    return  // ← 命中缓存，不重算
  }

  computed.globalVersion = globalVersion

  // 依赖没变化，不重算
  if (!computed.isSSR && computed.flags & EffectFlags.EVALUATED && !isDirty(computed)) {
    return
  }

  computed.flags |= EffectFlags.RUNNING

  // 设置 activeSub 为 computed，进行依赖追踪
  const prevSub = activeSub
  activeSub = computed
  shouldTrack = true

  try {
    prepareDeps(computed)     // 清理旧依赖
    const value = computed.fn(computed._value)  // 执行 getter
    if (dep.version === 0 || hasChanged(value, computed._value)) {
      computed._value = value
      dep.version++
    }
  } finally {
    activeSub = prevSub
    shouldTrack = prevShouldTrack
    cleanupDeps(computed)
    computed.flags &= ~EffectFlags.RUNNING
  }
}
```

---

## 五、关键概念速查

| 概念 | 含义 | 源码位置 |
|------|------|----------|
| `RefImpl` | ref 的实现类，包含 get/set value | `ref.ts:114` |
| `ComputedRefImpl` | computed 的实现类，惰性求值 + 缓存 | `computed.ts:47` |
| `Dep` | 依赖管理器，存储 version 和 subs 链表 | `dep.ts:67` |
| `Link` | Dep 与 Subscriber 之间的多对多连接 | `dep.ts:32` |
| `targetMap` | WeakMap 存储 target→key→Dep 的映射 | `dep.ts:240` |
| `refreshComputed` | computed 惰性求值 + 缓存判断 | `effect.ts:376` |
| `globalVersion` | 全局版本号，computed 缓存快速路径 | `dep.ts:19` |
| `EffectFlags.DIRTY` | 标记 computed 需要重新求值 | `effect.ts:41` |
| `Link.version` | 同步 dep.version，判断依赖是否变化 | `dep.ts:39` |
| `activeSub` | 当前正在执行的 Effect 或 Computed | `effect.ts:39` |

---

## 六、高频面试题（5 道）

### Q1：ref 和 reactive 的本质区别是什么？

**答案要点**：
- ref 包装基本类型，reactive 包装对象
- ref 有独立的 dep，reactive 每个 key 有独立的 dep
- ref 赋值触发整个 ref 的更新，reactive 可以精细化到每个 key

**详细解释**：

| | ref | reactive |
|--|-----|----------|
| 适用类型 | 基本类型 + 对象 | 仅对象 |
| dep 数量 | 一个 dep 管理整个 value | 每个 key 一个 dep |
| .value | 必须通过 .value 访问 | 直接访问属性 |
| 赋值触发 | 整个 ref 的 dep.trigger() | 仅该 key 的 dep.trigger() |

```
ref(1)           → RefImpl { dep: new Dep() }
reactive({a:1})  → Proxy → a:Dep, 共享同一个 Proxy

ref.value = 2   → dep.trigger() → 所有订阅者
state.a = 2    → a.dep.trigger() → 仅订阅 a 的订阅者
```

---

### Q2：computed 的惰性求值是如何实现的？

**答案要点**：
- 通过 `flags & EffectFlags.DIRTY` 标记是否需要重算
- 通过 `globalVersion === globalVersion` O(1) 判断是否命中缓存
- 只有被订阅（.value 被访问）时才会真正追踪依赖

**详细解释**：

```
computed(() => count.value * 2)

首次访问 .value：
  → refreshComputed
  → DIRTY 标记 → 执行 fn()
  → 追踪 count.dep，建立 Link
  → _value 缓存，清除 DIRTY

后续访问（count 未变）：
  → refreshComputed
  → DIRTY 未设置 + globalVersion 未变 → 直接返回 _value ✓

count.value = 1：
  → count.dep.trigger() → globalVersion++
  → computed.notify() → 设置 DIRTY
  → 下次访问 → 重新执行 fn()
```

源码位置：`effect.ts:376-430`

---

### Q3：Dep、Link、Subscriber 三者的关系是什么？

**答案要点**：
- Dep 是每个响应式属性的依赖管理器
- Link 是 Dep 和 Subscriber 之间的多对多连接
- Subscriber 是 Effect 或 Computed

**详细解释**：

```
targetMap:
  WeakMap<target, Map<key, Dep>>

Dep:
  ├── version: number
  ├── subs: Link  ──→ 订阅此 Dep 的所有 Subscriber
  └── activeLink ──→ 当前活跃的 Link

Link:
  ├── sub: Subscriber (Effect 或 Computed)
  ├── dep: Dep
  └── version: number  ──→ 同步 dep.version

Subscriber:
  ├── Effect ──→ 普通副作用
  └── ComputedRefImpl ──→ 派生值
```

一个 Dep 可以被多个 Subscriber 订阅（Link），一个 Subscriber 可以订阅多个 Dep。

---

### Q4：为什么 computed 的缓存能提升性能？

**答案要点**：
- computed 依赖未变时，直接返回缓存值，跳过 getter 执行
- globalVersion 提供 O(1) 的判断复杂度
- 避免不必要的重复计算

**详细解释**：

```
没有缓存时：
count.value = 0
double.value  → 执行 fn() → 2
double.value  → 再次执行 fn() → 2（浪费 CPU）
double.value  → 再次执行 fn() → 2（浪费 CPU）

有缓存时：
count.value = 0
double.value  → 执行 fn() → 2，_value 缓存，globalVersion 记录
double.value  → globalVersion 未变 → 直接返回 2 ✓
double.value  → globalVersion 未变 → 直接返回 2 ✓

count.value = 1：
  → count.dep.trigger() → globalVersion++
  → DIRTY 标记
double.value  → globalVersion 变了 → 重新执行 fn() → 2 ✓
```

缓存机制使得依赖未变时，computed 的访问是 O(1) 操作。

---

### Q5：watchEffect 和 computed 有什么区别？

**答案要点**：
- computed 是同步的 getter，必须有返回值
- watchEffect 是副作用，立即执行，支持异步
- computed 自动追踪依赖；watchEffect 需要手动访问响应式数据

**详细解释**：

| | computed | watchEffect |
|--|----------|-------------|
| 用途 | 派生值 | 副作用（打印、请求等）|
| 返回值 | 有 | 无 |
| 执行时机 | 惰性（访问时） | 立即执行 |
| 异步支持 | 不支持 | 支持 |
| 依赖追踪 | 自动 | 自动（需访问响应式数据） |

```javascript
// computed：派生值，有缓存
const double = computed(() => count.value * 2)

// watchEffect：副作用，立即执行，可异步
watchEffect(() => {
  console.log('count changed:', count.value)  // 立即执行
  fetch(`/api/${count.value}`)  // 支持异步
})
```

---

## 七、总结

ref 和 computed 的核心是 **Dep 依赖追踪 + Link 多对多连接 + globalVersion 缓存**：

```
读取 → track() + Link 建立 activeSub ↔ Dep 的映射
写入 → trigger() → version++ → globalVersion++
      → notify() → 遍历 subs → 触发 Subscriber

computed 缓存：
  → globalVersion 未变 + DIRTY 未设置 → 直接返回 _value ✓
```

- ref：基本响应式单元，通过 `.value` 触发 get/set
- computed：惰性求值 + 缓存，被视为"订阅其他 Dep 的 Subscriber"
- Dep：每个响应式属性的依赖管理器
- Link：Dep ↔ Subscriber 多对多连接
- globalVersion：O(1) 判断 computed 是否需要重算
