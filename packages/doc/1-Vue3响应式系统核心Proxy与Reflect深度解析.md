# Vue3 响应式系统核心：Proxy 与 Reflect 深度解析

> 深度等级：🌲 深入 | 适合面试冲刺、源码研究

## 一、概述

Vue 3 的响应式系统基于 ES6 Proxy 和 Reflect 构建，用 Proxy 拦截对象操作，用 Reflect 执行默认行为。相比 Vue 2 的 `Object.defineProperty`，Proxy 能拦截更多操作（新增属性、删除属性、数组下标访问等），且无需像 Vue 2 那样递归遍历。

```
Proxy 拦截读写操作 ──→ track() 建立依赖映射 ──→ trigger() 触发更新
       ↑                                                   ↓
       └──────────────── 数据变化 ←──────────────────────────┘
```

**核心模块关系**：

```
reactive()  ──→ createReactiveObject()
                        ├── new Proxy(target, baseHandlers)
                        ├── baseHandlers = mutableHandlers (可变)
                        └── 存储在 reactiveMap WeakMap 中
```

---

## 二、核心流程

### 2.1 Proxy 创建流程

```
reactive({ name: 'vue' })
    ↓
createReactiveObject(target, false, mutableHandlers, ..., reactiveMap)
    ↓
① 检查 target 是否已经是 Proxy ──→ 是则直接返回
② 检查 target 是否被 markRaw 跳过 ──→ 是则直接返回
③ 检查是否已存在 Proxy ──→ 是则返回缓存
④ 根据 target 类型选择 handlers
    ├── Object / Array ──→ baseHandlers (MutableReactiveHandler)
    └── Map / Set / WeakMap / WeakSet ──→ collectionHandlers
⑤ 创建 Proxy 并缓存到 reactiveMap
```

**源码** `reactive.ts:262-306`：

```typescript
function createReactiveObject(
  target: Target,
  isReadonly: boolean,
  baseHandlers: ProxyHandler<any>,
  collectionHandlers: ProxyHandler<any>,
  proxyMap: WeakMap<Target, any>,
) {
  // 已经是 Proxy 了 → 直接返回
  if (target[ReactiveFlags.RAW] && !(isReadonly && target[ReactiveFlags.IS_REACTIVE])) {
    return target
  }

  // 被 markRaw 跳过 / 不可扩展 → 直接返回
  if (target[ReactiveFlags.SKIP] || !Object.isExtensible(target)) {
    return target
  }

  // 已有缓存 → 直接返回
  const existingProxy = proxyMap.get(target)
  if (existingProxy) return existingProxy

  // 根据类型选择 Handler
  const targetType = targetTypeMap(toRawType(target))
  if (targetType === TargetType.INVALID) return target

  const proxy = new Proxy(
    target,
    targetType === TargetType.COLLECTION ? collectionHandlers : baseHandlers,
  )

  proxyMap.set(target, proxy)
  return proxy
}
```

---

### 2.2 get 拦截流程

**读取属性时**，Proxy 通过 `get` 拦截，建立依赖追踪：

```
proxy.name
    ↓
BaseReactiveHandler.get(target, 'name', receiver)
    ↓
┌─────────────────────────────────────────┐
│  1. 特殊 key 检查                        │
│     ReactiveFlags.SKIP ──→ 返回 target  │
│     ReactiveFlags.IS_REACTIVE ──→ true │
│     ReactiveFlags.RAW ──→ 返回原始对象   │
└─────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────┐
│  2. 数组特殊处理                         │
│     arrayInstrumentations['find'](...)  │
│     hasOwnProperty ──→ 特殊函数         │
└─────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────┐
│  3. Reflect.get 执行默认行为             │
│     res = Reflect.get(target, key)      │
└─────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────┐
│  4. 依赖追踪                             │
│     track(target, 'get', 'name')        │
└─────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────┐
│  5. 深层响应式 + ref 解包                │
│     isRef(res)? ──→ unwrap ref          │
│     isObject(res)? ──→ reactive(res)    │
└─────────────────────────────────────────┘
```

**源码** `baseHandlers.ts:55-134`：

```typescript
get(target: Target, key: string | symbol, receiver: object): any {
  // 1. 特殊 key：IS_REACTIVE, IS_READONLY, RAW 等
  if (key === ReactiveFlags.IS_REACTIVE) return !isReadonly
  if (key === ReactiveFlags.RAW) {
    // 检查 receiver 是否是同一个 Proxy
    if (receiver === reactiveMap.get(target)) return target
    return  // early return undefined
  }

  // 2. 数组方法拦截（find, includes 等）
  if (!isReadonly && isArray(target) && arrayInstrumentations[key]) {
    return arrayInstrumentations[key]
  }

  // 3. Reflect.get 执行默认读取
  const res = Reflect.get(target, key, isRef(target) ? target : receiver)

  // 4. 依赖追踪（只在非 readonly 时）
  if (!isReadonly) {
    track(target, TrackOpTypes.GET, key)
  }

  // 5. 浅响应式 → 直接返回
  if (isShallow) return res

  // 6. ref 解包：proxy.count → ref.value
  if (isRef(res)) {
    return isArray(target) && isIntegerKey(key) ? res : res.value
  }

  // 7. 深层响应式：嵌套对象 → 递归代理
  if (isObject(res)) {
    return isReadonly ? readonly(res) : reactive(res)
  }

  return res
}
```

---

### 2.3 set 拦截流程

**写入属性时**，Proxy 通过 `set` 拦截，触发更新：

```
proxy.name = 'vue3'
    ↓
MutableReactiveHandler.set(target, 'name', 'vue3', receiver)
    ↓
┌─────────────────────────────────────────┐
│  1. 获取旧值                             │
│     oldValue = target['name']           │
└─────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────┐
│  2. ref 处理                             │
│     oldValue 是 ref 但新值不是 ref        │
│     → oldValue.value = value（原地更新） │
└─────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────┐
│  3. Reflect.set 执行默认写入             │
│     result = Reflect.set(...)          │
└─────────────────────────────────────────┘
    ↓
┌─────────────────────────────────────────┐
│  4. 触发更新（仅在同一 target 时）        │
│     target === toRaw(receiver) && result │
│     ├── 新增属性 ──→ TriggerOpTypes.ADD │
│     └── 修改属性 ──→ TriggerOpTypes.SET │
└─────────────────────────────────────────┘
```

**源码** `baseHandlers.ts:142-192`：

```typescript
set(
  target: Record<string | symbol, unknown>,
  key: string | symbol,
  value: unknown,
  receiver: object,
): boolean {
  let oldValue = target[key]

  // ref 原地更新：proxy.ref = newVal → ref.value = newVal
  if (!isArray(target) && isRef(oldValue) && !isRef(value)) {
    oldValue.value = value  // 不触发 trigger，只更新 ref
    return true
  }

  const hadKey = isArray(target) && isIntegerKey(key)
    ? Number(key) < target.length
    : hasOwn(target, key)

  // Reflect.set 执行默认写入
  const result = Reflect.set(target, key, value, receiver)

  // 同一 target + 写入成功 → 触发更新
  if (target === toRaw(receiver) && result) {
    if (!hadKey) {
      trigger(target, TriggerOpTypes.ADD, key, value)      // 新增
    } else if (hasChanged(value, oldValue)) {
      trigger(target, TriggerOpTypes.SET, key, value, oldValue)  // 修改
    }
  }
  return result
}
```

---

## 三、完整示例

### 示例 1：reactive 基本流程

```javascript
const obj = reactive({ count: 0 })

// 读取 → track 建立依赖
console.log(obj.count)
// → get 拦截 → track(target, 'get', 'count')
// → 在 targetMap 中建立 "count dep → activeEffect" 的映射

// 写入 → trigger 触发更新
obj.count = 1
// → set 拦截 → trigger(target, 'set', 'count', 1, 0)
// → 遍历 count dep 的 subs，通知所有订阅的 effect
```

### 示例 2：深层响应式

```javascript
const state = reactive({
  user: {
    name: 'vue',
    age: 10
  }
})

// 读取嵌套属性
console.log(state.user.name)
// → get 'user' → reactive(state.user) 递归代理
// → get 'name' → track(target, 'get', 'name')

// 写入嵌套属性（同样触发更新）
state.user.name = 'vue3'
// → get 'user' → 返回 proxy
// → set 'name' → trigger('set', 'name')
```

### 示例 3：四种 Handler 对比

```javascript
const state = reactive({ name: 'vue' })      // MutableReactiveHandler
const ro = readonly({ name: 'vue' })         // ReadonlyReactiveHandler
const shallow = shallowReactive({             // shallowReactiveHandlers
  deep: { nested: true }
})

state.name = 'changed'   // ✓ 可变
ro.name = 'changed'      // ✗ 警告：target is readonly
shallow.deep.nested = false  // ✗ 深层不变响应式
```

---

## 四、关键源码解析

### 4.1 四种 Handler 类

```
BaseReactiveHandler        ──→ get 拦截（公共逻辑）
    ├── ReactiveFlags 处理
    ├── 数组方法劫持
    ├── ref 自动解包
    └── 深层代理递归

MutableReactiveHandler     ──→ set/deleteProperty/has/ownKeys
    └── 继承 BaseReactiveHandler
        ├── set ──→ trigger ADD/SET
        ├── deleteProperty ──→ trigger DELETE
        ├── has ──→ track HAS
        └── ownKeys ──→ track ITERATE

ReadonlyReactiveHandler   ──→ 继承 BaseReactiveHandler
    ├── set ──→ 警告（不可写）
    └── deleteProperty ──→ 警告（不可删除）
```

**Handler 导出** `baseHandlers.ts:251-264`：

```typescript
// 可变响应式
export const mutableHandlers: ProxyHandler<object> =
  new MutableReactiveHandler()

// 只读响应式
export const readonlyHandlers: ProxyHandler<object> =
  new ReadonlyReactiveHandler()

// 浅层响应式（不递归）
export const shallowReactiveHandlers: MutableReactiveHandler =
  new MutableReactiveHandler(true)

// 浅层只读
export const shallowReadonlyHandlers: ReadonlyReactiveHandler =
  new ReadonlyReactiveHandler(true)
```

### 4.2 ReactiveFlags 枚举

**源码** `constants.ts`：

```typescript
enum ReactiveFlags {
  SKIP = '__v_skip',         // markRaw 标记，不做代理
  IS_REACTIVE = '__v_isReactive',  // 标记是 reactive 对象
  IS_READONLY = '__v_isReadonly',  // 标记是 readonly 对象
  IS_SHALLOW = '__v_isShallow',    // 标记是浅层响应式
  RAW = '__v_raw',           // 获取原始对象
}
```

### 4.3 collectionHandlers（Map/Set/WeakMap/WeakSet）

**源码** `collectionHandlers.ts`：

```typescript
// 集合类型的代理使用独立的 Handler
// 因为 Map.prototype.get/set 等方法需要特殊拦截
// 例如：map.set(key, value) 需要 track map.get(key) 的依赖
```

---

## 五、关键概念速查

| 概念 | 含义 | 源码位置 |
|------|------|----------|
| `BaseReactiveHandler` | Proxy Handler 基类，get 拦截逻辑 | `baseHandlers.ts:49` |
| `MutableReactiveHandler` | 可变对象 Handler，set/deleteProperty/has/ownKeys | `baseHandlers.ts:137` |
| `ReadonlyReactiveHandler` | 只读 Handler，set/delete 警告 | `baseHandlers.ts:225` |
| `ReactiveFlags` | 特殊 key 枚举，控制代理行为 | `constants.ts` |
| `createReactiveObject` | 创建响应式对象的工厂函数 | `reactive.ts:262` |
| `reactiveMap` | WeakMap 缓存 reactive 对象 | `reactive.ts:26` |
| `targetTypeMap` | 判断 target 类型（COMMON/COLLECTION/INVALID） | `reactive.ts:43` |
| `Reflect.get/set` | 执行默认对象操作，内部通过 receiver 传递 | `baseHandlers.ts:99-106` |

---

## 六、高频面试题（5 道）

### Q1：Proxy 相比 Object.defineProperty 的优势是什么？

**答案要点**：
- Proxy 能拦截更多操作：属性新增、删除、in 操作符
- Proxy 不需要递归遍历，惰性代理
- Proxy 可以拦截数组下标访问

**详细解释**：

| 特性 | Object.defineProperty | Proxy |
|------|---------------------|-------|
| 新增属性 | 需手动 Vue.set | 自动拦截 ✓ |
| 删除属性 | 需手动 Vue.delete | 自动拦截 ✓ |
| in 操作符 | 无法拦截 | has 拦截 ✓ |
| 数组下标 | 需特殊处理 | 自动拦截 ✓ |
| 代理层级 | 需递归遍历 | 惰性代理 ✓ |

```
// Vue 2：新增属性不会触发更新
obj.newKey = 'value'  // 不会响应！

// Vue 3：Proxy 自动拦截
proxy.newKey = 'value'  // 自动 trigger('ADD')
```

---

### Q2：Reflect 的作用是什么？为什么要用 Reflect？

**答案要点**：
- Reflect 是 ES6 的元编程 API，提供对象操作的默认行为
- Reflect.get/set 的第三个参数 receiver 处理 this 绑定
- 保证原型链访问的正确性

**详细解释**：

```typescript
// 没有 Reflect：
const res = target[key]  // 直接访问，可能丢失原型链上的 getter

// 有 Reflect：
const res = Reflect.get(target, key, receiver)
//                                    ↑
//                         如果 target 有原型链上的 getter，
//                         receiver 确保 getter 中的 this 指向 proxy
```

当对象有继承关系时，`Reflect.get(target, key, receiver)` 确保：如果 key 在原型链上，getter 的 this 指向 proxy 而不是 target。

---

### Q3：为什么 ref 会自动解包？

**答案要点**：
- 在 `get` 拦截中，检测到 `isRef(res)` 时返回 `res.value`
- 数组中的整数 key 不解包（避免数组方法混淆）
- 这是 Proxy get 拦截和 ref 实现的深度配合

**详细解释**：

```typescript
// baseHandlers.ts:120-124
if (isRef(res)) {
  // 数组 + 整数 key → 不解包
  // 例如：items[0] 返回 ref，而不是 ref.value
  const value = targetIsArray && isIntegerKey(key) ? res : res.value
  return isReadonly && isObject(value) ? readonly(value) : value
}
```

```
state = reactive({ count: ref(0) })

state.count          → get → 检测到是 ref → 返回 ref.value = 0
state.count++        → set → ref.value++ → ref.dep.trigger()
```

---

### Q4：readonly 是如何实现的？

**答案要点**：
- 使用 `ReadonlyReactiveHandler`，继承 `BaseReactiveHandler`
- `get` 不调用 `track()`（不建立依赖）
- `set/deleteProperty` 只打警告，不执行实际操作

**详细解释**：

```typescript
// baseHandlers.ts:225-248
class ReadonlyReactiveHandler extends BaseReactiveHandler {
  set(target, key) {
    warn(`Set operation on key "${key}" failed: target is readonly.`)
    return true  // 返回 true 但不实际写入
  }

  deleteProperty(target, key) {
    warn(`Delete operation on key "${key}" failed: target is readonly.`)
    return true
  }
}
```

注意：readonly 的 `get` 仍然会递归代理深层对象，使嵌套属性也只读。

---

### Q5：markRaw 的实现原理？

**答案要点**：
- 在对象上标记 `__v_skip = true`
- `createReactiveObject` 检查此标记，直接返回原对象
- 嵌套在 reactive 对象内的 markRaw 对象也不会被代理

**详细解释**：

```typescript
// reactive.ts:288-290
if (target[ReactiveFlags.SKIP] || !Object.isExtensible(target)) {
  return target
}

// markRaw 实现
export function markRaw<T extends object>(value: T): Raw<T> {
  def(value, ReactiveFlags.SKIP, true)  // 标记跳过
  return value
}
```

```
const raw = markRaw({ nested: true })
const state = reactive({ outer: raw })

state.outer.nested  // → raw.nested，不会被代理
```

---

## 七、总结

Vue 3 的响应式核心是 **Proxy + Reflect + track/trigger**：

```
Proxy 拦截所有对象操作
    ↓
Reflect 执行默认行为（保持原型链正确）
    ↓
track() 建立"属性 → 订阅者"的依赖映射
    ↓
trigger() 遍历订阅者，触发更新
```

- Proxy：拦截 get/set/deleteProperty/has/ownKeys
- Reflect：执行默认操作，保证 this 绑定正确
- 四种 Handler：mutable/readonly/shallowReactive/shallowReadonly
- 深层代理：嵌套对象惰性递归代理
- ref 解包：在 get 拦截中自动展开 ref
