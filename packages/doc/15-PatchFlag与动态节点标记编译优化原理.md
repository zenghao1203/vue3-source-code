# PatchFlag 与动态节点标记编译优化原理

## 概述 (Overview)

Vue 3 引入了一项重要的编译时优化技术——**PatchFlag**（补丁标志）。这项技术使得运行时能够精确地知道虚拟 DOM 中哪些节点需要更新，从而跳过大量静态节点的比对操作，大幅提升渲染性能。

### 核心问题

在 Vue 2 中，每次状态变化都需要对整个组件模板进行完整的虚拟 DOM diff。即使模板中有 99% 的内容是静态的，diff 算法也必须遍历每一个节点来确认这一点。这造成了巨大的性能浪费。

### Vue 3 的解决方案

```
┌─────────────────────────────────────────────────────────────────┐
│                         模板源码                                 │
│  <div class="static">                                           │
│    <span>静态内容</span>                                         │
│    <span :class="dynamic">{{ msg }}</span>    ← 只有这里需要更新 │
│  </div>                                                          │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ 编译器分析
┌─────────────────────────────────────────────────────────────────┐
│  PatchFlag 标记                                                │
│  - div: 无 PatchFlag (完全静态)                                  │
│  - span(静态文本): 无 PatchFlag                                  │
│  - span(动态): patchFlag = PatchFlags.TEXT                      │
└─────────────────────────────────────────────────────────────────┘
                              │
                              ▼ 运行时优化
┌─────────────────────────────────────────────────────────────────┐
│  patchBlockChildren() 只遍历 dynamicChildren                     │
│  跳过所有静态节点的比对                                          │
└─────────────────────────────────────────────────────────────────┘
```

## 核心概念

### 1. PatchFlag 定义

PatchFlag 是编译器生成的优化提示，告诉运行时「这个元素有哪些类型的动态内容」。它们定义在 `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/shared/src/patchFlags.ts`：

```typescript
// patchFlags.ts 第 19-124 行
export enum PatchFlags {
  TEXT = 1,                    // 动态文本内容
  CLASS = 1 << 1,              // 动态 class 绑定
  STYLE = 1 << 2,              // 动态 style 绑定
  PROPS = 1 << 3,              // 动态 props（除 class/style 外）
  FULL_PROPS = 1 << 4,         // 动态键名（需要完整 diff）
  NEED_HYDRATION = 1 << 5,     // 需要 hydration
  STABLE_FRAGMENT = 1 << 6,    // 子顺序稳定的 fragment
  KEYED_FRAGMENT = 1 << 7,     // 有 key 的 fragment
  UNKEYED_FRAGMENT = 1 << 8,   // 无 key 的 fragment
  NEED_PATCH = 1 << 9,         // 需要额外 patch（如 ref、指令）
  DYNAMIC_SLOTS = 1 << 10,      // 动态插槽
  DEV_ROOT_FRAGMENT = 1 << 11,  // 开发时根 fragment
  CACHED = -1,                  // 缓存的静态 vnode
  BAIL = -2,                    // 退出优化模式
}
```

### 2. 标志位设计原理

PatchFlag 使用**位运算**来组合多个标志，这是性能关键的设计：

```typescript
// 组合多个标志
const flag = TEXT | CLASS | STYLE  // 1 | 2 | 4 = 7

// 检查是否存在某个标志
if (flag & TEXT) {       // true (7 & 1 = 1)
  // 处理动态文本
}
if (flag & CLASS) {      // true (7 & 2 = 2)
  // 处理动态 class
}
```

**优势**：
- 存储效率高：多个标志可以用一个数字表示
- 检查速度快：只需一次位运算

### 3. Block 与 dynamicChildren

**Block** 是 Vue 3 编译优化的核心概念。每个 Block 维护一个 `dynamicChildren` 数组，只包含需要更新的动态子节点。

```
┌──────────────────────────────────────────────────────────────┐
│                        Block (div)                          │
│  ┌────────────────────────────────────────────────────────┐  │
│  │  dynamicChildren: [                                   │  │
│  │    VNode(span, patchFlag=TEXT),   ← {{ msg }}        │  │
│  │    VNode(span, patchFlag=CLASS),   ← :class="cls"     │  │
│  │  ]                                                     │  │
│  └────────────────────────────────────────────────────────┘  │
│                                                              │
│  静态子节点（不在 dynamicChildren 中）：                       │
│  - "静态文本节点"                                             │
│  - VNode(span, 无 patchFlag)                                 │
└──────────────────────────────────────────────────────────────┘
```

在 `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/vnode.ts` 中定义：

```typescript
// vnode.ts 第 266-291 行
export const blockStack: VNode['dynamicChildren'][] = []
export let currentBlock: VNode['dynamicChildren'] = null

// 打开一个块
export function openBlock(disableTracking = false): void {
  blockStack.push((currentBlock = disableTracking ? null : []))
}

// 关闭当前块
export function closeBlock(): void {
  blockStack.pop()
  currentBlock = blockStack[blockStack.length - 1] || null
}
```

Block 的创建过程：

```typescript
// vnode.ts 第 369-386 行
export function createBlock(
  type: VNodeTypes | ClassComponent,
  props?: Record<string, any> | null,
  children?: any,
  patchFlag?: number,
  dynamicProps?: string[],
): VNode {
  return setupBlock(
    createVNode(
      type,
      props,
      children,
      patchFlag,
      dynamicProps,
      true /* isBlock: prevent a block from tracking itself */,
    ),
  )
}

// setupBlock 将 currentBlock 设置为 vnode.dynamicChildren
// vnode.ts 第 324-336 行
function setupBlock(vnode: VNode) {
  vnode.dynamicChildren =
    isBlockTreeEnabled > 0 ? currentBlock || (EMPTY_ARR as any) : null
  closeBlock()
  if (isBlockTreeEnabled > 0 && currentBlock) {
    currentBlock.push(vnode)
  }
  return vnode
}
```

## 编译优化详解

### 1. 编译器如何生成 PatchFlag

编译器在转换元素时分析动态绑定，并设置相应的 PatchFlag。源码位于 `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/compiler-core/src/transforms/transformElement.ts`：

```typescript
// transformElement.ts 第 427-486 行分析 PatchFlag
const analyzePatchFlag = ({ key, value }: Property) => {
  if (isStaticExp(key)) {
    const name = key.content

    if (name === 'ref') {
      hasRef = true
    } else if (name === 'class') {
      hasClassBinding = true
    } else if (name === 'style') {
      hasStyleBinding = true
    } else if (name !== 'key' && !dynamicPropNames.includes(name)) {
      dynamicPropNames.push(name)  // 动态 props
    }
  } else {
    hasDynamicKeys = true  // 动态键名
  }
}
```

然后在第 724-747 行设置 PatchFlag：

```typescript
// patchFlag 分析结果生成
if (hasDynamicKeys) {
  patchFlag |= PatchFlags.FULL_PROPS
} else {
  if (hasClassBinding && !isComponent) {
    patchFlag |= PatchFlags.CLASS
  }
  if (hasStyleBinding && !isComponent) {
    patchFlag |= PatchFlags.STYLE
  }
  if (dynamicPropNames.length) {
    patchFlag |= PatchFlags.PROPS
  }
  if (hasHydrationEventBinding) {
    patchFlag |= PatchFlags.NEED_HYDRATION
  }
}
```

### 2. hoistedStatic - 静态提升

编译器会将静态内容提升到渲染函数外部，避免重复创建。定义在 `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/compiler-core/src/transforms/cacheStatic.ts`：

```typescript
// cacheStatic.ts 第 40-49 行
export function cacheStatic(root: RootNode, context: TransformContext): void {
  walk(
    root,
    undefined,
    context,
    !!getSingleElementRoot(root),  // 根节点不提升
  )
}
```

静态提升的条件判断在第 253-355 行：

```typescript
export function getConstantType(
  node: TemplateChildNode | SimpleExpressionNode | CacheExpression,
  context: TransformContext,
): ConstantTypes {
  // ...
  if (codegenNode.patchFlag === undefined) {
    // 无 patchFlag 的元素可能是完全静态的
    let returnType = ConstantTypes.CAN_STRINGIFY
    // 检查 props、children 等
    // ...
  }
}
```

### 3. Block 的创建时机

Block 在以下情况创建：

```
┌─────────────────────────────────────────────────────────────┐
│                    Block 创建时机                           │
├─────────────────────────────────────────────────────────────┤
│  1. v-if/v-else-if/v-else 分支                              │
│  2. v-for 循环                                              │
│  3. 动态组件 <component :is="...">                          │
│  4. Teleport / Suspense / KeepAlive                         │
│  5. <svg> 和 <foreignObject> 元素                           │
│  6. 包含 PatchFlag 的元素                                   │
│  7. 动态 class/style/props 绑定的元素                       │
└─────────────────────────────────────────────────────────────┘
```

对于 v-if 的处理（`vIf.ts` 第 240-304 行）：

```typescript
function createChildrenCodegenNode(
  branch: IfBranchNode,
  keyIndex: number,
  context: TransformContext,
): BlockCodegenNode | MemoExpression {
  // ...
  if (needFragmentWrapper) {
    // 需要 Fragment 包装
    let patchFlag = PatchFlags.STABLE_FRAGMENT
    return createVNodeCall(
      context,
      helper(FRAGMENT),
      createObjectExpression([keyProperty]),
      children,
      patchFlag,
      undefined,
      undefined,
      true,  // isBlock = true
      // ...
    )
  } else {
    // 直接将子元素转为 block
    const ret = (firstChild as ElementNode).codegenNode
    if (vnodeCall.type === NodeTypes.VNODE_CALL) {
      convertToBlock(vnodeCall, context)
    }
    injectProp(vnodeCall, keyProperty, context)
    return ret
  }
}
```

### 4. v-once 与静态缓存

v-once 标记的元素会被缓存，只创建一次。定义在 `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/compiler-core/src/transforms/vOnce.ts`：

```typescript
// vOnce.ts 第 8-28 行
export const transformOnce: NodeTransform = (node, context) => {
  if (node.type === NodeTypes.ELEMENT && findDir(node, 'once', true)) {
    if (seen.has(node) || context.inVOnce || context.inSSR) {
      return
    }
    seen.add(node)
    context.inVOnce = true
    context.helper(SET_BLOCK_TRACKING)
    return () => {
      context.inVOnce = false
      const cur = context.currentNode as ElementNode | IfNode | ForNode
      if (cur.codegenNode) {
        cur.codegenNode = context.cache(
          cur.codegenNode,
          true /* isVNode */,
          true /* inVOnce */,
        )
      }
    }
  }
}
```

## 运行时 Patch 流程

### 1. patchElement 中的优化

运行时在 `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/renderer.ts` 的 `patchElement` 函数中处理 PatchFlag：

```typescript
// renderer.ts 第 827-908 行
const patchElement = (
  n1: VNode,
  n2: VNode,
  // ...
) => {
  const el = (n2.el = n1.el!)
  let { patchFlag, dynamicChildren, dirs } = n2

  // HMR 或 block 结构不稳定时退化为完整 diff
  if (dynamicChildren &&
      (!n1.dynamicChildren ||
       n1.dynamicChildren.length !== dynamicChildren.length)) {
    patchFlag = 0
    optimized = false
    dynamicChildren = null
  }

  // 关键优化：只 patch dynamicChildren
  if (dynamicChildren) {
    patchBlockChildren(
      n1.dynamicChildren!,
      dynamicChildren,
      el,
      parentComponent,
      parentSuspense,
      resolveChildrenNamespace(n2, namespace),
      slotScopeIds,
    )
  } else if (!optimized) {
    // 完整 diff
    patchChildren(/* ... */)
  }

  // 根据 PatchFlag 进行精确更新
  if (patchFlag > 0) {
    if (patchFlag & PatchFlags.FULL_PROPS) {
      patchProps(el, oldProps, newProps, /* ... */)
    } else {
      if (patchFlag & PatchFlags.CLASS) {
        hostPatchProp(el, 'class', null, newProps.class, namespace)
      }
      if (patchFlag & PatchFlags.STYLE) {
        hostPatchProp(el, 'style', oldProps.style, newProps.style, /* ... */)
      }
      if (patchFlag & PatchFlags.PROPS) {
        const propsToUpdate = n2.dynamicProps!
        for (let i = 0; i < propsToUpdate.length; i++) {
          const key = propsToUpdate[i]
          const prev = oldProps[key]
          const next = newProps[key]
          if (prev !== next) {
            hostPatchProp(el, key, prev, next, namespace, /* ... */)
          }
        }
      }
      if (patchFlag & PatchFlags.TEXT) {
        // 文本更新是最常见的，直接比较
        if (n1.children !== n2.children) {
          hostSetElementText(el, n2.children as string)
        }
      }
    }
  }
}
```

### 2. patchBlockChildren - 优化模式的核心

```typescript
// renderer.ts 第 1063-1100 行
const patchBlockChildren = (
  oldChildren: VNode[],
  newChildren: VNode[],
  el: Element,
  // ...
) => {
  for (let i = 0; i < newChildren.length; i++) {
    const oldChild = oldChildren[i]
    const newChild = newChildren[i]
    // 优化模式：按顺序比较 dynamicChildren
    // 静态节点已经被跳过
    if (oldChild.dynamicChildren !== undefined) {
      // oldChild 也是一个 block
      updateElement(oldChild, newChild, /* ... */)
    } else {
      // 旧的 static 节点被跳过，不会执行到这里
    }
  }
}
```

## 完整示例

### 模板源码

```vue
<div class="container">
  <h1>{{ title }}</h1>
  <p :class="paragraphClass">{{ content }}</p>
  <span style="color: red">静态样式</span>
  <button @click="handleClick">静态文本</button>
</div>
```

### 编译生成的渲染函数

```javascript
// 编译器生成的代码（简化）
const _hoisted_1 = { class: "container" }
const _hoisted_2 = { style: {"color":"red"} }

function render(ctx) {
  return (openBlock(), createBlock('div', _hoisted_1, [
    // 静态内容被提升
    createVNode('h1', null, ctx.title, 1 /* TEXT */),
    createVNode('p', { class: ctx.paragraphClass }, ctx.content, 2 /* CLASS */),
    createVNode('span', _hoisted_2, '静态样式'),
    createVNode('button', { onClick: ctx.handleClick }, '静态文本'),
  ]))
}
```

### PatchFlag 分析

| 元素 | PatchFlag | 含义 |
|------|-----------|------|
| div | 无 | 完全静态，提升到 _hoisted_1 |
| h1 | TEXT (1) | 动态文本内容 |
| p | CLASS (2) | 动态 class 绑定 |
| span | 无 | 静态 props 和 children |
| button | 无 | 静态 props（onClick 被提升） |

### 运行时行为

当 `title` 变化时：
1. 进入 `patchElement` 处理 div block
2. 遍历 `dynamicChildren`：[h1, p]
3. h1 通过 TEXT 标志直接更新文本
4. p 通过 CLASS 标志更新 class
5. span 和 button 完全跳过

## 动态插槽标记

当插槽内容是动态的时，编译器会设置 `DYNAMIC_SLOTS` 标志：

```typescript
// transformElement.ts 第 176-180 行
if (hasDynamicSlots) {
  patchFlag |= PatchFlags.DYNAMIC_SLOTS
}
```

在 vnode.ts 第 851-853 行处理：

```typescript
if (slotFlag === SlotFlags.FORWARDED && currentRenderingInstance) {
  if ((currentRenderingInstance.slots as RawSlots)._ === SlotFlags.STABLE) {
    // ...
  } else {
    vnode.patchFlag |= PatchFlags.DYNAMIC_SLOTS
  }
}
```

这确保了动态插槽的组件总是强制更新。

## 概念速查表

| 概念 | 说明 |
|------|------|
| `PatchFlag` | 编译时添加的优化标志，标记动态内容类型 |
| `dynamicChildren` | Block 维护的动态子节点数组 |
| `Block` | 包含 dynamicChildren 的 vnode 节点 |
| `hoistedStatic` | 提升到渲染函数外部的静态 vnode |
| `openBlock()` | 打开块，开始收集动态节点 |
| `createBlock()` | 创建块，结束动态节点收集 |
| `patchBlockChildren()` | 只遍历 dynamicChildren 的优化 patch |

## 面试题

### Q1: PatchFlag 使用位运算有什么好处？

**答案**：
1. **存储效率高**：一个数字可以表示多个标志，如 `TEXT | CLASS | STYLE = 7`
2. **检查速度快**：位运算 `flag & TEXT` 比数组遍历 `flags.includes(TEXT)` 快得多
3. **组合灵活**：可以方便地通过 `|` 组合多个标志

### Q2: dynamicChildren 的更新流程是什么？

**答案**：
1. 编译器在编译时分析模板，识别动态节点并创建 `dynamicChildren` 数组
2. 组件更新时，调用 `patchElement` 处理 block
3. 如果存在 `dynamicChildren`，调用 `patchBlockChildren`
4. `patchBlockChildren` 只遍历 `dynamicChildren` 中的节点
5. 静态子节点完全跳过，不进行任何比较

### Q3: 什么情况下会退出优化模式？

**答案**：
1. `patchFlag === PatchFlags.BAIL (-2)` 时
2. block 结构不稳定时（如 HMR 更新导致 children 数量变化）
3. 使用了动态键名（`:[key]="value"`），因为需要处理删除旧键的情况

### Q4: v-if 和 v-for 同时使用时如何处理 Block？

**答案**：
1. v-if 的每个分支都会创建一个 block
2. v-for 的每个循环项也会创建一个 block
3. 编译器会优化单元素分支，不需要 Fragment 包装
4. 使用 `convertToBlock` 将普通 vnode 转为 block

### Q5: hoistedStatic 的提升条件是什么？

**答案**：
1. 节点必须是完全静态的（无任何动态绑定）
2. 节点没有 patchFlag 或只有 `NEED_PATCH` / `TEXT` 标志
3. props 可以被提升（静态对象或缓存表达式）
4. 根节点不能提升（可能有父级传递的属性）
5. v-if 单元素分支不能提升（必须是 block）

## 总结

PatchFlag 是 Vue 3 编译优化的核心机制，它通过：

1. **编译时分析**：识别静态和动态内容，添加精确的标志
2. **Block 树结构**：维护 dynamicChildren，只追踪需要更新的节点
3. **运行时优化**：根据 PatchFlag 进行精确的 DOM 操作，跳过静态子树

这套机制使得 Vue 3 在大多数场景下能够实现**接近 vanilla JS** 的性能水平，因为编译器已经帮我们完成了「哪些地方需要更新」的分析工作。
