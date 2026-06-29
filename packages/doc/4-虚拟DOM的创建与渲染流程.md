# 虚拟 DOM 的创建与渲染流程

> 深度等级：🌲 深入 | 适合面试冲刺、源码研究

## 一、概述

虚拟 DOM（VNode）是 Vue 3 响应式系统与真实 DOM 之间的桥梁。Vue 不直接操作 DOM，而是先创建 VNode 树，通过 diff 算法比较新旧 VNode 树，最后只对差异部分进行真实 DOM 操作。

```
模板/手写 render
    ↓
h() / createVNode()
    ↓
VNode 树（虚拟 DOM）
    ↓
patch(VNode, oldVNode)
    ↓
真实 DOM 更新
```

**核心价值**：
- 将 DOM 操作抽象为 JS 对象操作，避免频繁操作真实 DOM
- 通过 diff 算法最小化 DOM 更新
- 兼容跨平台渲染（DOM、SSR、Weex）

---

## 二、核心流程

### 2.1 VNode 创建流程

```
h('div', { class: 'box' }, [h('span', 'hello')])
    ↓
h() 函数（简化 createVNode 调用）
    ↓
createVNode(type, props, children, patchFlag, dynamicProps)
    ↓
┌─────────────────────────────────────┐
│  1. 类型规范化                      │
│     - 如果是已存在的 VNode → cloneVNode  │
│     - 如果是 ClassComponent → 规范化处理  │
└─────────────────────────────────────┘
    ↓
┌─────────────────────────────────────┐
│  2. props 处理                      │
│     - class / style 规范化            │
│     - 响应式对象需要克隆（允许修改）    │
└─────────────────────────────────────┘
    ↓
┌─────────────────────────────────────┐
│  3. shapeFlag 编码                  │
│     - Element / Component / Text 等  │
└─────────────────────────────────────┘
    ↓
┌─────────────────────────────────────┐
│  4. children 规范化                 │
│     - 数组/字符串/数字/单个 VNode    │
└─────────────────────────────────────┘
    ↓
VNode 对象
```

### 2.2 VNode 树与 DOM 树对应关系

```
VNode 树                          真实 DOM 树
─────────────────────────────      ─────────────────────────────
{ type: 'div', children: [...] }  <div>
  ├── { type: 'span', ... }         ├── <span>hello</span>
  └── { type: 'span', ... }         └── <span>world</span>

el 指针指向真实 DOM 节点:
vnode.el ──────────────────────────→ <div> (HTMLElement)
```

### 2.3 patch 流程概览

```
patch(n1, n2, container)
    │
    ├──→ isSameVNodeType(n1, n2)?
    │        │
    │        ├──→ No  →  unmount(n1) + mount(n2)
    │        │
    │        └──→ Yes →  patch(n1, n2)
    │                      │
    │                      ├──→ Element
    │                      │        └──→ patchElement()
    │                      │
    │                      ├──→ Text
    │                      │        └──→ patchText()
    │                      │
    │                      ├──→ Component
    │                      │        └──→ patchComponent()
    │                      │
    │                      ├──→ Fragment
    │                      │        └──→ patchFragment()
    │                      │
    │                      └──→ Suspense
    │                               └──→ patchSuspense()
```

---

## 三、完整示例

### 示例 1：h() 函数创建 VNode

```javascript
import { h } from 'vue'

// 基础元素
const vnode = h('div', { class: 'container' }, 'Hello')

// 带子元素
const vnodeWithChildren = h('ul', [
  h('li', { key: 'a' }, 'Item A'),
  h('li', { key: 'b' }, 'Item B'),
])

// 组件
import MyComponent from './MyComponent'
const componentVNode = h(MyComponent, { msg: 'Hello' })

// 渲染结果：
// VNode = {
//   type: 'div',
//   props: { class: 'container' },
//   children: 'Hello',
//   el: <div>,
//   shapeFlag: ShapeFlags.ELEMENT
// }
```

### 示例 2：render 函数中的 VNode 创建

```javascript
// 编译后的 render 函数（简化）
function render(_ctx) {
  return _createElementVNode(
    "div",
    { class: "container" },
    [
      _createElementVNode("span", null, "Hello"),
      _createElementVNode("span", null, _toDisplayString(_ctx.msg))
    ],
    8, /* PatchFlags.KEYED_FRAGMENT */
    ["class"]
  )
}
```

### 示例 3：cloneVNode 的使用

```javascript
const original = h('div', { class: 'original' }, 'content')
const cloned = cloneVNode(original, { class: 'modified' })

// cloned.props.class = 'modified'
// cloned.type = original.type
// cloned.children = original.children
// 注意：只做浅拷贝，children 对象不变
```

---

## 四、关键源码解析

### 4.1 VNode 接口定义

**源码** `vnode.ts:161-234`：

```typescript
export interface VNode<HostNode, HostElement, ExtraProps> {
  __v_isVNode: true           // 标记是 VNode
  [ReactiveFlags.SKIP]: true  // 跳过响应式追踪

  type: VNodeTypes            // 'div' | Component | Text | Comment | Fragment | Teleport | Suspense
  props: VNodeProps | null    // 属性（class, style, onClick 等）
  key: PropertyKey | null      // v-for 的 key
  ref: VNodeNormalizedRef | null // ref 引用

  children: VNodeNormalizedChildren  // 子节点
  component: ComponentInternalInstance | null  // 组件实例

  // DOM 相关
  el: HostNode | null              // 指向真实 DOM 节点
  anchor: HostNode | null          // fragment 锚点
  target: HostElement | null        // Teleport 目标容器

  // 优化相关
  shapeFlag: number   // 位标志：ELEMENT | COMPONENT | TEXT_CHILDREN | ARRAY_CHILDREN | ...
  patchFlag: number   // 编译优化标志
  dynamicChildren: (VNode[] & { hasOnce?: boolean }) | null  // 动态子节点（Block 优化）
}
```

### 4.2 h() 函数实现

**源码** `h.ts:204-232`：

```typescript
export function h(type: any, propsOrChildren?: any, children?: any): VNode {
  try {
    setBlockTracking(-1)  // 禁止 h() 内追踪 block
    const l = arguments.length

    if (l === 2) {
      // h('div', {}) 或 h('div', 'text') 或 h('div', vnode)
      if (isObject(propsOrChildren) && !isArray(propsOrChildren)) {
        if (isVNode(propsOrChildren)) {
          return createVNode(type, null, [propsOrChildren])
        }
        return createVNode(type, propsOrChildren)  // props
      }
      return createVNode(type, null, propsOrChildren)  // children
    } else {
      // h('div', {}, children)
      if (l > 3) {
        children = Array.prototype.slice.call(arguments, 2)
      } else if (l === 3 && isVNode(children)) {
        children = [children]
      }
      return createVNode(type, propsOrChildren, children)
    }
  } finally {
    setBlockTracking(1)
  }
}
```

### 4.3 createVNode 函数

**源码** `vnode.ts:548-620`：

```typescript
function _createVNode(
  type: VNodeTypes | ClassComponent,
  props: (Data & VNodeProps) | null = null,
  children: unknown = null,
  patchFlag: number = 0,
  dynamicProps: string[] | null = null,
  isBlockNode = false,
): VNode {
  // 1. 处理已是 VNode 的 type（vnode as :is）
  if (isVNode(type)) {
    const cloned = cloneVNode(type, props, true)
    if (children) normalizeChildren(cloned, children)
    return cloned
  }

  // 2. ClassComponent 处理
  if (isClassComponent(type)) {
    type = type.__vccOpts
  }

  // 3. props 规范化（class / style）
  if (props) {
    props = guardReactiveProps(props)!
    let { class: klass, style } = props
    if (klass) props.class = normalizeClass(klass)
    if (isObject(style)) props.style = normalizeStyle(style)
  }

  // 4. shapeFlag 编码
  const shapeFlag = isString(type)
    ? ShapeFlags.ELEMENT
    : isSuspense(type) ? ShapeFlags.SUSPENSE
    : isTeleport(type) ? ShapeFlags.TELEPORT
    : isObject(type) ? ShapeFlags.STATEFUL_COMPONENT
    : isFunction(type) ? ShapeFlags.FUNCTIONAL_COMPONENT
    : 0

  return createBaseVNode(type, props, children, patchFlag, dynamicProps, shapeFlag)
}
```

### 4.4 ShapeFlags 定义

**源码** `shared/src/shapeFlags.ts`：

```typescript
export enum ShapeFlags {
  ELEMENT = 1,                    // 普通 HTML 元素
  FUNCTIONAL_COMPONENT = 1 << 1, // 函数式组件
  STATEFUL_COMPONENT = 1 << 2,   // 有状态组件
  TEXT_CHILDREN = 1 << 3,        // 文本子节点
  ARRAY_CHILDREN = 1 << 4,        // 数组子节点
  SLOTS_CHILDREN = 1 << 5,       // 插槽子节点
  TELEPORT = 1 << 6,             // Teleport 组件
  SUSPENSE = 1 << 7,             // Suspense 组件
  COMPONENT = STATEFUL_COMPONENT | FUNCTIONAL_COMPONENT,
}
```

### 4.5 cloneVNode 函数

**源码** `vnode.ts:654-703`：

```typescript
export function cloneVNode<T, U>(
  vnode: VNode<T, U>,
  extraProps?: (Data & VNodeProps) | null,
  mergeRef = false,
): VNode<T, U> {
  const { props, ref, patchFlag, children, transition } = vnode
  const mergedProps = extraProps ? mergeProps(props || {}, extraProps) : props

  const cloned: VNode<T, U> = {
    __v_isVNode: true,
    __v_skip: true,
    type: vnode.type,
    props: mergedProps,
    key: mergedProps && normalizeKey(mergedProps),
    ref: extraProps && extraProps.ref
      ? mergeRef && ref ? [ref, normalizeRef(extraProps)!] : normalizeRef(extraProps)
      : ref,
    children: patchFlag === PatchFlags.CACHED && isArray(children)
      ? (children as VNode[]).map(deepCloneVNode)
      : children,
    shapeFlag: vnode.shapeFlag,
    patchFlag: extraProps && vnode.type !== Fragment
      ? patchFlag | PatchFlags.FULL_PROPS  // 有额外 props 需要全量比对
      : patchFlag,
    dynamicProps: vnode.dynamicProps,
    dynamicChildren: vnode.dynamicChildren,
    // ... 其他属性克隆
  }
  return cloned
}
```

---

## 五、关键概念速查

| 概念 | 含义 | 源码位置 |
|------|------|----------|
| `VNode` | 虚拟 DOM 节点，描述真实 DOM 的 JS 对象 | `vnode.ts:161` |
| `h()` | 创建 VNode 的便捷函数，内部调用 createVNode | `h.ts:204` |
| `createVNode` | 创建 VNode 的核心工厂函数 | `vnode.ts:548` |
| `cloneVNode` | 克隆已有 VNode，可合并 extraProps | `vnode.ts:654` |
| `ShapeFlags` | 位标志，表示 VNode 类型（元素/组件/文本等） | `shapeFlags.ts:1` |
| `PatchFlags` | 编译优化标志，标记动态内容 | `patchFlags.ts:19` |
| `shapeFlag` | VNode 的类型标志位 | `vnode.ts:223` |
| `patchFlag` | 动态内容标记（TEXT/CLASS/STYLE/PROPS 等） | `vnode.ts:224` |
| `dynamicChildren` | 动态子节点数组（Block 优化用） | `vnode.ts:232` |
| `el` | VNode 对应的真实 DOM 节点引用 | `vnode.ts:199` |
| `Text` / `Comment` / `Fragment` | 特殊 VNode 类型 | `vnode.ts:64-72` |

---

## 六、高频面试题（5 道）

### Q1：VNode 的 shapeFlag 是如何编码的？

**答案要点**：
- 使用位运算，每种类型占一个 bit
- 通过 `|` 可以组合多个类型
- 通过 `&` 可以检测是否包含某类型

**详细解释**：

```typescript
// shapeFlag 编码示例
const shapeFlag = isString(type)
  ? ShapeFlags.ELEMENT                              // 0001 = 1
  : isObject(type)
    ? ShapeFlags.STATEFUL_COMPONENT                  // 0100 = 4
    : isFunction(type)
      ? ShapeFlags.FUNCTIONAL_COMPONENT             // 0010 = 2
      : 0

// 检测组件 + 有状态
if (shapeFlag & ShapeFlags.COMPONENT) { ... }
// 检测是元素且有数组子节点
if (shapeFlag & (ShapeFlags.ELEMENT | ShapeFlags.ARRAY_CHILDREN)) { ... }
```

源码位置：`vnode.ts:610-619`，`shapeFlags.ts:1-13`

---

### Q2：h() 函数和 createVNode 有什么区别？

**答案要点**：
- h() 是面向用户的便捷 API，自动处理参数重载
- createVNode 是底层工厂，编译生成的代码直接调用
- h() 内部调用 createVNode

**详细解释**：

```typescript
// h() 自动识别参数形式
h('div')           → createVNode('div', null, null)
h('div', {})       → createVNode('div', {}, null)
h('div', 'text')   → createVNode('div', null, 'text')
h('div', [v1, v2])→ createVNode('div', null, [v1, v2])
h('div', {}, v1)   → createVNode('div', {}, v1)

// 编译后的 render 函数直接用 createVNode（更快）
// 因为 h() 需要处理多种参数形式，有额外开销
_createElementVNode("div", { class: "c" }, [...], 8)
```

源码位置：`h.ts:204-232`，`vnode.ts:548`

---

### Q3：cloneVNode 什么时候会被调用？

**答案要点**：
- 组件 `:is="vnode"` 使用已有 VNode 作为动态组件
- 编译器生成的代码中使用 v-once（缓存静态 VNode）
- 手动在 render 函数中克隆 VNode

**详细解释**：

```typescript
// 场景1：vnode as :is
const vnode = h(MyComponent)
h(resolveComponent('componentA'), null, vnode)
// → createVNode 收到已是 VNode 的 type
// → cloneVNode(vnode)

import { vOnce } from './vOnce'
// 场景2：v-once（编译后）
const vnode = _createElementVNode("div", ...)
// 再次访问时：cloneVNode(vnode, null, true)
```

源码位置：`vnode.ts:563-579`

---

### Q4：VNode 的 el 指针是什么时候指向真实 DOM 的？

**答案要点**：
- mount 阶段：patch() → mountElement() 时设置
- el 是 VNode 与真实 DOM 的连接桥梁

**详细解释**：

```
createVNode()        → el = null（尚未挂载）
                          ↓
mountComponent()      → 创建真实 DOM
  → renderComponentRoot()
    → patch(subTree, ...) → patchElement()
                          ↓
                      createElement('div')
                          ↓
                      vnode.el = newDiv  ← 挂载后 el 指向真实 DOM
```

el 在 `renderer.ts` 的 mountElement 中被赋值。后续 patch 阶段通过 `oldVNode.el` 找到要替换的 DOM 节点。

---

### Q5：dynamicChildren 的作用是什么？

**答案要点**：
- Block 优化的核心：只 patch 动态节点
- 编译器生成，跳过静态子树
- 大幅减少 diff 比较范围

**详细解释**：

```vue
<!-- 模板：只有 {{ msg }} 是动态的 -->
<div class="static">
  <span>{{ msg }}</span>
</div>

<!-- 编译后：dynamicChildren 标记动态节点 -->
_createElementVNode("div", { class: "static" }, [
  _createElementVNode("span", null, _toDisplayString(_ctx.msg), 1)
], 1, ["class"])
//                                                         ↑
//                                                   dynamicChildren = [spanVNode]
```

```
patch 阶段：

旧 VNode (有 dynamicChildren) ──→ 只遍历 dynamicChildren
                                        ↓
                                   [spanVNode] ← 只比较这一个

跳过整个静态 div 子树的 diff！
```

源码位置：`vnode.ts:232`，`renderer.ts:827-908`（patchElement）

---

## 七、总结

VNode 是 Vue 3 响应式与 DOM 操作的桥梁：

```
h() / createVNode() ──→ VNode 树 ──→ patch() ──→ 真实 DOM
       创建                      比对              更新
```

- VNode 用 JS 对象描述真实 DOM，包含 type、props、children、el 等
- ShapeFlags 用位运算编码 VNode 类型
- h() 是便捷 API，createVNode 是底层工厂
- cloneVNode 用于复用已有 VNode
- el 指针在 mount 时建立，连接 VNode 与真实 DOM
- dynamicChildren 是 Block 优化的关键，跳过静态子树 diff
