# Vue3 指令系统 (v-if / v-for / v-model) 实现原理

## 一、概述

Vue3 的指令系统是其响应式渲染的核心组成部分，通过编译时优化和运行时配合，实现了高效的 DOM 更新。本文档深入分析三种最重要指令的实现原理：

- **v-if**: 条件渲染，通过创建/销毁 Comment VNode 实现
- **v-for**: 循环渲染，通过 key 优化子节点 Diff 流程
- **v-model**: 双向绑定，编译为 `:value` + `@input` 的语法糖

**深度等级**: 🌲 深入

**源码位置**:
- v-if/v-for 运行时: `packages/runtime-core/src/vnode.ts`
- v-model 编译器: `packages/compiler-core/src/transforms/vModel.ts`
- 指令钩子运行时: `packages/runtime-core/src/directives.ts`
- 渲染器调用指令: `packages/runtime-core/src/renderer.ts`

---

## 二、v-if 条件渲染原理

### 2.1 核心流程

```
┌─────────────────────────────────────────────────────────────┐
│                      v-if 切换流程                          │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│   模板: <div v-if="show">Hello</div>                       │
│                          │                                  │
│                          ▼                                  │
│   ┌─────────────────────────────────────────┐               │
│   │        编译器生成 render 函数            │               │
│   │  show ? createVNode('div', ...) :      │               │
│   │        createCommentVNode('v-if')      │               │
│   └─────────────────────────────────────────┘               │
│                          │                                  │
│                          ▼                                  │
│   ┌─────────────────────────────────────────┐               │
│   │        runtime: patch 阶段              │               │
│   │  - show=true: 创建 div VNode 并挂载     │               │
│   │  - show=false: 创建 Comment VNode       │               │
│   └─────────────────────────────────────────┘               │
│                          │                                  │
│                          ▼                                  │
│   ┌─────────────────────────────────────────┐               │
│   │        DOM 结果                         │               │
│   │  true  →  <div>Hello</div>             │               │
│   │  false →  <!--v-if--> (注释节点)        │               │
│   └─────────────────────────────────────────┘               │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 2.2 关键源码解析

**源码位置**: `packages/runtime-core/src/vnode.ts:777-786`

```typescript
// createCommentVNode - 创建 Comment VNode 作为 v-if 的"空"状态
export function createCommentVNode(
  text: string = '',
  asBlock: boolean = false,  // v-if 分支必须创建为 block
): VNode {
  return asBlock
    ? (openBlock(), createBlock(Comment, null, text))  // ← v-if 走这里
    : createVNode(Comment, null, text)
}
```

**关键点**:
1. `asBlock=true` 确保 v-if 为每个分支创建独立的 Block
2. `Comment` 类型 VNode 在 DOM 中渲染为 HTML 注释节点 `<!-- -->`
3. Block 结构使 v-if 可以被 Vue 的动态子节点追踪优化

### 2.3 v-if 的 Block 机制

**源码位置**: `packages/runtime-core/src/vnode.ts:260-265`

```typescript
// 注释说明: v-if 和 v-for 是模板结构动态变化的两种方式
// 一旦我们把 v-if 分支和 v-for fragment 都视为 Block
// 就可以将模板划分为嵌套的 Block，每个 Block 内部结构稳定
export const blockStack: VNode['dynamicChildren'][] = []
export let currentBlock: VNode['dynamicChildren'] = null
```

**Block 追踪流程**:

```
┌──────────────────────────────────────────────────────┐
│                    openBlock()                       │
│  ┌────────────────────────────────────────┐          │
│  │  currentBlock = []  (创建新块)          │          │
│  └────────────────────────────────────────┘          │
│                        │                             │
│                        ▼                             │
│  ┌────────────────────────────────────────┐          │
│  │  createElementBlock / createBlock()   │          │
│  │  - 创建 VNode                          │          │
│  │  - VNode.dynamicChildren = currentBlock│          │
│  └────────────────────────────────────────┘          │
│                        │                             │
│                        ▼                             │
│  ┌────────────────────────────────────────┐          │
│  │  setupBlock()                          │          │
│  │  - vnode.dynamicChildren = currentBlock │          │
│  │  - closeBlock() 恢复父 block            │          │
│  └────────────────────────────────────────┘          │
└──────────────────────────────────────────────────────┘
```

---

## 三、v-for 循环渲染原理

### 3.1 核心流程

```
┌─────────────────────────────────────────────────────────────┐
│                      v-for 循环流程                          │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│   模板: <li v-for="item in items" :key="item.id">          │
│                          │                                  │
│                          ▼                                  │
│   ┌─────────────────────────────────────────┐               │
│   │        编译器生成 render 函数            │               │
│   │  items.map(item =>                      │               │
│   │    createElementBlock('li', {key: item.id}, ...))       │
│   └─────────────────────────────────────────┘               │
│                          │                                  │
│                          ▼                                  │
│   ┌─────────────────────────────────────────┐               │
│   │        runtime: patchKeyedChildren      │               │
│   │  - 旧子节点建立 key → index 映射         │               │
│   │  - 新子节点遍历，寻找匹配项              │               │
│   │  - 通过最长递增子序列(LIS)优化移动        │               │
│   └─────────────────────────────────────────┘               │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 3.2 patchKeyedChildren 完整 Diff 流程

**源码位置**: `packages/runtime-core/src/renderer.ts:1804-2045`

```
┌─────────────────────────────────────────────────────────────────┐
│                  patchKeyedChildren Diff 算法                    │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  旧子节点: [a, b, c, d, e]  (c1)                                 │
│  新子节点: [a, b, e, d, c]  (c2)                                 │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ 步骤1: sync from start (从头同步)                        │    │
│  │   a → a  ✓  patch(a, a)                                  │    │
│  │   b → b  ✓  patch(b, b)                                  │    │
│  │   c → e     不匹配，退出                                 │    │
│  │  结果: i=2, e1=4, e2=4                                   │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ 步骤2: sync from end (从尾同步)                          │    │
│  │   e1=4(c) ←→ e2=4(c)  不匹配，退出                       │    │
│  │  结果: 保持 i=2, e1=4, e2=4                             │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ 步骤3: common sequence + mount (新增)                     │    │
│  │   i > e1? 否 (2 > 4? 否)                                 │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ 步骤4: common sequence + unmount (删除)                  │    │
│  │   i > e2? 否 (2 > 4? 否)                                 │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │ 步骤5: unknown sequence (未知序列 - 核心)                 │    │
│  │                                                         │    │
│  │  5.1 建立新子节点 key → index 映射:                       │    │
│  │      {e:2, d:3, c:4}                                     │    │
│  │                                                         │    │
│  │  5.2 遍历旧子节点，找匹配并 patch:                         │    │
│  │      c → 找到 e (newIndex=2)? patch(c, e)                │    │
│  │      d → 找到 d (newIndex=3)? patch(d, d)                │    │
│  │      e → 找到 c (newIndex=4)? patch(e, c)                │    │
│  │                                                         │    │
│  │  5.3 通过 LIS 计算最短移动路径:                           │    │
│  │      newIndexToOldIndexMap = [3, 4, 2] (e,d,c的旧索引)  │    │
│  │      LIS = [1, 2] (指向 d, c) → 稳定序列                 │    │
│  │                                                         │    │
│  │  5.4 逆序遍历，移动并挂载新节点:                           │    │
│  │      i=2: c 不在 LIS 中 → 移动到正确位置                 │    │
│  │      i=1: d 在 LIS[1] → 不移动                          │    │
│  │      i=0: e 不在 LIS[0] → 移动到正确位置                │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### 3.3 v-for 的 key 重要性

**为什么需要 key**：

```
旧子节点: [A, B, C]  (无 key - 按位置匹配)
新子节点: [C, A, B]

匹配过程:
  A → C  (位置0: 不匹配，创建新的 C，删除旧的 A)
  B → A  (位置1: 不匹配，创建新的 A，删除旧的 B)
  C → B  (位置2: 不匹配，创建新的 B，删除旧的 C)

问题: 所有节点都被视为"不同"，无法复用，触发3次创建+3次删除
```

```
旧子节点: [A(key=1), B(key=2), C(key=3)]  (有 key)
新子节点: [C(key=3), A(key=1), B(key=2)]

匹配过程 (keyToNewIndexMap: {C:0, A:1, B:2}):
  A(key=1) → newIndex=1 → 找到匹配 → patch(A, A)
  B(key=2) → newIndex=2 → 找到匹配 → patch(B, B)
  C(key=3) → newIndex=0 → 找到匹配 → patch(C, C)
  新增: C(key=3) 在位置0 → 移动

结果: 只需移动 1 个节点，完全复用原有 DOM
```

---

## 四、v-model 双向绑定原理

### 4.1 核心流程

```
┌─────────────────────────────────────────────────────────────┐
│                    v-model 编译流程                          │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│   模板: <input v-model="msg">                              │
│                          │                                  │
│                          ▼                                  │
│   ┌─────────────────────────────────────────┐               │
│   │  编译器 transformModel() 转换             │               │
│   │  packages/compiler-core/src/transforms/vModel.ts:86-127 │
│   └─────────────────────────────────────────┘               │
│                          │                                  │
│                          ▼                                  │
│   ┌─────────────────────────────────────────┐               │
│   │  生成_props_ 结构:                       │               │
│   │  [                                                                │
│   │    { props: [ { key: 'modelValue', value: msg } ] },  // :value="msg"     │
│   │    { key: 'onUpdate:modelValue',                              │               │
│   │      value: '$event => (msg = $event)' }  // @input="..."  │
│   │  ]                                                               │
│   └─────────────────────────────────────────┘               │
│                          │                                  │
│                          ▼                                  │
│   ┌─────────────────────────────────────────┐               │
│   │  运行时: 普通元素 → value + @input       │               │
│   │         组件   → modelValue + emit      │               │
│   └─────────────────────────────────────────┘               │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 4.2 编译器转换详解

**源码位置**: `packages/compiler-core/src/transforms/vModel.ts:86-127`

```typescript
// 第86行: 确定 prop 名称
const propName = arg ? arg : createSimpleExpression('modelValue', true)
//   └─ v-model="msg"        → modelValue
//   └─ v-model:foo="msg"    → foo

// 第87-91行: 确定事件名称
const eventName = arg
  ? isStaticExp(arg)
    ? `onUpdate:${camelize(arg.content)}`  // v-model:foo → onUpdate:foo
    : createCompoundExpression(['"onUpdate:" + ', arg])
  : `onUpdate:modelValue`  // v-model → onUpdate:modelValue

// 第115-119行: 生成赋值表达式
assignmentExp = createCompoundExpression([
  `${eventArg} => ((`,    // $event =>
  exp,                    // msg
  `) = $event)`,          // = $event
])
// 结果: $event => (msg = $event)
```

**编译示例**:

| 模板 | 生成的 Props |
|------|-------------|
| `<input v-model="msg">` | `{modelValue: msg, 'onUpdate:modelValue': $event => (msg = $event)}` |
| `<input v-model:value="msg">` | `{value: msg, 'onUpdate:value': $event => (msg = $event)}` |

### 4.3 运行时处理

**对于普通元素** (如 input):

```javascript
// 实际运行时等价于:
<input :value="msg" @input="msg = $event.target.value" />
```

**对于组件**:

```javascript
// 实际运行时等价于:
<CustomInput :modelValue="msg" @update:modelValue="msg = $event" />
```

---

## 五、指令对象与钩子函数

### 5.1 指令接口定义

**源码位置**: `packages/runtime-core/src/directives.ts:28-96`

```typescript
// 第28-39行: DirectiveBinding - 指令绑定对象
export interface DirectiveBinding<
  Value = any,
  Modifiers extends string = string,
  Arg = any,
> {
  instance: ComponentPublicInstance | Record<string, any> | null  // 所属组件实例
  value: Value                          // 指令的值
  oldValue: Value | null                 // 上一次的值 (更新时)
  arg?: Arg                              // 指令参数 (如 v-my-directive:arg 中的 arg)
  modifiers: DirectiveModifiers<Modifiers>  // 修饰符对象
  dir: ObjectDirective<any, Value, Modifiers, Arg>  // 指令对象本身
}

// 第41-52行: DirectiveHook - 指令钩子签名
export type DirectiveHook<
  HostElement = any,
  Prev = VNode<any, HostElement> | null,  // 旧 VNode (更新时)
  Value = any,
  Modifiers extends string = string,
  Arg = any,
> = (
  el: HostElement,           // DOM 元素
  binding: DirectiveBinding, // 绑定信息
  vnode: VNode,              // 新 VNode
  prevVNode: Prev,            // 旧 VNode (更新/卸载时)
) => void

// 第63-96行: ObjectDirective - 完整指令对象
export interface ObjectDirective<
  HostElement = any,
  Value = any,
  Modifiers extends string = string,
  Arg = any,
> {
  created?: DirectiveHook<HostElement, null, Value, Modifiers, Arg>
  beforeMount?: DirectiveHook<HostElement, null, Value, Modifiers, Arg>
  mounted?: DirectiveHook<HostElement, null, Value, Modifiers, Arg>
  beforeUpdate?: DirectiveHook<HostElement, VNode, Value, Modifiers, Arg>
  updated?: DirectiveHook<HostElement, VNode, Value, Modifiers, Arg>
  beforeUnmount?: DirectiveHook<HostElement, null, Value, Modifiers, Arg>
  unmounted?: DirectiveHook<HostElement, null, Value, Modifiers, Arg>
  getSSRProps?: SSRDirectiveHook<Value, Modifiers, Arg>
  deep?: boolean
}
```

### 5.2 指令生命周期与渲染器配合

```
┌─────────────────────────────────────────────────────────────────┐
│                    指令生命周期钩子调用流程                        │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  mountElement (挂载阶段)                                          │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  dirs && invokeDirectiveHook(vnode, null, 'created')     │  │
│  │  dirs && invokeDirectiveHook(vnode, null, 'beforeMount')│  │
│  │                           ↓                                │  │
│  │                    hostInsert(el, container, anchor)      │  │
│  │                           ↓                                │  │
│  │  dirs && invokeDirectiveHook(vnode, null, 'mounted')      │  │
│  └───────────────────────────────────────────────────────────┘  │
│                                                                  │
│  patchElement (更新阶段)                                          │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  dirs && invokeDirectiveHook(n2, n1, 'beforeUpdate')      │  │
│  │                           ↓                                │  │
│  │                    patchProps / patchChildren              │  │
│  │                           ↓                                │  │
│  │  dirs && invokeDirectiveHook(n2, n1, 'updated')           │  │
│  └───────────────────────────────────────────────────────────┘  │
│                                                                  │
│  unmount (卸载阶段)                                              │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │  dirs && invokeDirectiveHook(vnode, null, 'beforeUnmount')│  │
│  │                           ↓                                │  │
│  │                    remove(el) / unmount children           │  │
│  │                           ↓                                │  │
│  │  dirs && invokeDirectiveHook(vnode, null, 'unmounted')    │  │
│  └───────────────────────────────────────────────────────────┘  │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

### 5.3 invokeDirectiveHook 实现

**源码位置**: `packages/runtime-core/src/directives.ts:170-200`

```typescript
export function invokeDirectiveHook(
  vnode: VNode,
  prevVNode: VNode | null,
  instance: ComponentInternalInstance | null,
  name: keyof ObjectDirective,  // 'created' | 'mounted' | 'beforeUpdate' | etc.
): void {
  const bindings = vnode.dirs!  // 获取该 VNode 的所有指令
  const oldBindings = prevVNode && prevVNode.dirs!

  for (let i = 0; i < bindings.length; i++) {
    const binding = bindings[i]

    // 更新 oldValue
    if (oldBindings) {
      binding.oldValue = oldBindings[i].value
    }

    // 获取对应的钩子函数
    let hook = binding.dir[name] as DirectiveHook | DirectiveHook[] | undefined

    // 兼容性处理: 2.x 风格的指令钩子
    if (__COMPAT__ && !hook) {
      hook = mapCompatDirectiveHook(name, binding.dir, instance)
    }

    if (hook) {
      // 暂停依赖追踪，因为在生命周期钩子中可能触发副作用
      pauseTracking()

      // 调用钩子，传入: el, binding, vnode, prevVNode
      callWithAsyncErrorHandling(
        hook,
        instance,
        ErrorCodes.DIRECTIVE_HOOK,
        [vnode.el, binding, vnode, prevVNode]
      )

      resetTracking()
    }
  }
}
```

### 5.4 withDirectives 使用方式

**源码位置**: `packages/runtime-core/src/directives.ts:135-168`

```typescript
// 将指令附加到 VNode 上
export function withDirectives<T extends VNode>(
  vnode: T,
  directives: DirectiveArguments,  // [[directive, value], [directive, value, arg, modifiers]]
): T {
  const instance = getComponentPublicInstance(currentRenderingInstance)
  const bindings: DirectiveBinding[] = vnode.dirs || (vnode.dirs = [])

  for (let i = 0; i < directives.length; i++) {
    let [dir, value, arg, modifiers = EMPTY_OBJ] = directives[i]

    // 函数形式的指令自动转换为 {mounted, updated} 形式
    if (isFunction(dir)) {
      dir = {
        mounted: dir,
        updated: dir,
      } as ObjectDirective
    }

    if (dir.deep) {
      traverse(value)  // 深度追踪
    }

    bindings.push({
      dir,
      instance,
      value,
      oldValue: void 0,
      arg,
      modifiers,
    })
  }
  return vnode
}
```

---

## 六、编译指令 vs 运行时指令

### 6.1 编译指令 (v-if / v-for / v-model)

这些是 Vue 编译器内置的指令，编译阶段直接转换为 JavaScript 代码：

| 指令 | 编译产物 | 运行时行为 |
|------|---------|-----------|
| v-if |三元表达式或 && 短路 | 创建 Comment VNode |
| v-for | Array.map() + key 属性 | 调用 patchKeyedChildren |
| v-model | :value + @input props | 双向绑定更新 |

### 6.2 运行时指令 (自定义指令)

运行时指令通过 `v-xxx` 语法使用，通过 `withDirectives` 附加到 VNode：

```javascript
// 定义指令
const myDirective = {
  mounted(el, binding, vnode, prevVNode) {
    console.log('指令已挂载:', binding.value)
  },
  updated(el, binding, vnode, prevVNode) {
    console.log('值已更新:', binding.oldValue, '->', binding.value)
  }
}

// 使用指令
h('div', withDirectives(h('span'), [
  [myDirective, 'hello']
]))
```

### 6.3 两者的本质区别

```
┌─────────────────────────────────────────────────────────────┐
│                    编译指令 vs 运行时指令                     │
├─────────────────────────────────────────────────────────────┤
│                                                              │
│  编译指令:                                                    │
│  ┌────────────────────────────────────────────────────┐     │
│  │  <div v-if="show"> → show ? createVNode(...) :     │     │
│  │                        createCommentVNode(...)     │     │
│  │                                                     │     │
│  │  特点:                                               │     │
│  │  - 编译时消除overhead                               │     │
│  │  - 生成优化后的 JavaScript 代码                       │     │
│  │  - 无运行时指令对象开销                              │     │
│  └────────────────────────────────────────────────────┘     │
│                                                              │
│  运行时指令:                                                  │
│  ┌────────────────────────────────────────────────────┐     │
│  │  <div v-focus> → withDirectives(h('div'), [       │     │
│  │                         [vFocus, undefined]        │     │
│  │                       ])                           │     │
│  │                                                     │     │
│  │  特点:                                               │     │
│  │  - 保留指令对象结构                                  │     │
│  │  - 通过 dirs 数组存储                                │     │
│  │  - 渲染时调用 invokeDirectiveHook                    │     │
│  └────────────────────────────────────────────────────┘     │
│                                                              │
└─────────────────────────────────────────────────────────────┘
```

---

## 七、关键概念速查表

| 概念 | 含义 | 源码位置 |
|------|------|---------|
| `createCommentVNode` | 创建 Comment VNode 用于 v-if false 分支 | `vnode.ts:777` |
| `openBlock/createBlock` | 创建 Block 用于动态子节点追踪 | `vnode.ts:284/369` |
| `patchKeyedChildren` | v-for 的核心 Diff 算法 | `renderer.ts:1804` |
| `getSequence` | 计算最长递增子序列用于优化移动 | `renderer.ts:2566` |
| `transformModel` | v-model 编译器转换函数 | `compiler-core/vModel.ts:23` |
| `DirectiveBinding` | 指令绑定对象接口 | `directives.ts:28` |
| `ObjectDirective` | 完整指令对象(含所有钩子) | `directives.ts:63` |
| `invokeDirectiveHook` | 调用指令生命周期钩子 | `directives.ts:170` |
| `withDirectives` | 将指令附加到 VNode | `directives.ts:135` |

---

## 八、总结

Vue3 指令系统的设计体现了编译时优化与运行时灵活性的完美平衡：

1. **v-if** 通过 `createCommentVNode` + Block 机制实现条件渲染，编译器生成三元表达式，运行时创建注释节点占位

2. **v-for** 依赖 `patchKeyedChildren` 算法，利用 key 实现高效的子节点复用，通过 LIS 优化移动操作

3. **v-model** 是编译时语法糖，被转换为基础的 `:value` + `@input` 模式，支持组件层面的 `modelValue` + `update:modelValue`

4. **自定义指令** 通过 `withDirectives` 附加到 VNode，在渲染器特定阶段通过 `invokeDirectiveHook` 调用各生命周期钩子

5. **编译指令与运行时指令** 的本质区别在于：编译指令在编译阶段消除了指令抽象的开销，而运行时指令保留了完整的指令对象结构

---

## 九、高频面试题

### Q1: v-if 和 v-show 的区别是什么？各自适用于什么场景？

**答案要点**：
- v-if 是"真正"的条件渲染，会创建/销毁 DOM 节点和组件实例
- v-show 只是切换 CSS 的 display 属性，DOM 节点始终存在

**详细解释**：
```
v-if 流程:
  show=true  →  创建 VNode → 挂载到 DOM
  show=false →  unmount VNode → 从 DOM 移除

v-show 流程:
  show=true  →  el.style.display = ""
  show=false →  el.style.display = "none"
```

**适用场景**：
- v-if: 条件很少改变（减少 DOM 节点数量）
- v-show: 频繁切换（避免创建/销毁开销）

---

### Q2: v-for 中为什么必须使用 key？不用会有什么后果？

**答案要点**：
- key 帮助 Vue 追踪每个节点的唯一身份，实现高效的 DOM 复用
- 不用 key 时，Vue 采用"位置匹配"策略，可能导致状态错乱

**详细解释**：
详见本文档 3.3 节"v-for 的 key 重要性"的图示说明。

---

### Q3: v-model 的原理是什么？它是如何实现双向绑定的？

**答案要点**：
- 编译时: `v-model="msg"` 转换为 `:modelValue="msg"` + `@update:modelValue="msg = $event"`
- 运行时: 组件内部通过 emit('update:modelValue', newValue) 触发更新

**详细解释**：
```
<input v-model="msg">

编译后等价于:
<input :modelValue="msg" @update:modelValue="msg = $event">

用户输入时:
  1. input 触发 input 事件
  2. @update:modelValue 处理函数执行 msg = $event
  3. msg 更新触发组件重新渲染
```

---

### Q4: Vue3 的 patchKeyedChildren 算法的时间复杂度是多少？

**答案要点**：
- 最优 O(n)：所有节点顺序一致，只需从头到尾 patch 一遍
- 最坏 O(n log n)：需要通过 LIS 计算最优移动序列

**详细解释**：
```
步骤1 (sync from start): O(n)
步骤2 (sync from end):   O(n)
步骤3/4 (新增/删除):     O(n)
步骤5 (未知序列 diff):   O(n) + O(n log n) for LIS
                          = O(n log n)
```

---

### Q5: 自定义指令的 created 和 mounted 钩子有什么区别？

**答案要点**：
- `created`: 元素刚创建，DOM 还未插入，props 已解析完毕
- `mounted`: 元素已插入 DOM 树

**源码对应**：
```typescript
// renderer.ts:692-694
if (dirs) {
  invokeDirectiveHook(vnode, null, parentComponent, 'created')
}
// 此时 el 已创建但未插入 container

// renderer.ts:735
hostInsert(el, container, anchor)  // DOM 插入

// renderer.ts:748
dirs && invokeDirectiveHook(vnode, null, parentComponent, 'mounted')
// 此时 el 已插入 DOM
```

**适用场景**：
- `created`: 初始化元素属性（如添加第三方库）
- `mounted`: 操作 DOM（如 focus、获取尺寸）
