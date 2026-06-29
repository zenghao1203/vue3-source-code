# Vue3 Teleport 组件实现原理

## 概述

Teleport 是 Vue3 提供的一个内置组件，它可以将子组件渲染到 DOM 树中的任意位置，而不是局限于组件的模板层级。这在处理模态框、通知提示、全屏覆盖层等场景时非常有用，避免了 CSS z-index 和定位的复杂性。

Teleport 的核心特性：
- 将内容传送到任意 DOM 节点
- 支持字符串选择器或直接元素引用作为目标容器
- 支持 `disabled` 属性来控制是否传送
- 嵌套 Teleport 可以链式传递
- 与 Suspense 特性深度集成

---

## 核心流程图

### Teleport 挂载流程

```
初始渲染 (n1 == null)
============================================================

  1. 创建注释节点作为 placeholder 和 mainAnchor
  ┌─────────────────────────────────────────────────────┐
  │  placeholder (el)        mainAnchor (anchor)         │
  │      │                        │                      │
  │      ▼                        ▼                      │
  │  <!--teleport start-->   <!--teleport end-->         │
  │                                                       │
  │           [原始容器 container]                       │
  └─────────────────────────────────────────────────────┘

  2. 判断 disabled 状态
         │
         ├─ disabled = true  ──→  直接挂起到 container
         │                              │
         │                              ▼
         │                    ┌─────────────────┐
         │                    │  mountChildren  │
         │                    │  到 container   │
         │                    └─────────────────┘
         │
         └─ disabled = false ──→  调用 mountToTarget()
                                        │
                                        ▼
                              ┌─────────────────────────┐
                              │  resolveTarget()        │
                              │  获取目标容器 DOM       │
                              └─────────────────────────┘
                                        │
                                        ▼
                              ┌─────────────────────────┐
                              │  prepareAnchor()        │
                              │  创建 targetStart       │
                              │  和 targetAnchor        │
                              └─────────────────────────┘
                                        │
                                        ▼
                              ┌─────────────────────────┐
                              │  mountChildren          │
                              │  到目标容器 target      │
                              └─────────────────────────┘
```

### Teleport 更新流程 (n1 != null)

```
更新阶段 (n1 != null)
============================================================

  ┌──────────────────────────────────────────────┐
  │            patchChildren / patchBlockChildren │
  │              更新现有子节点                   │
  └──────────────────────────────────────────────┘
                        │
                        ▼
  ┌──────────────────────────────────────────────┐
  │            判断状态变化                       │
  └──────────────────────────────────────────────┘
                        │
         ┌──────────────┼──────────────┐
         │              │              │
         ▼              ▼              ▼
   enabled→disabled  disabled→enabled   target 变化
         │              │              │
         ▼              ▼              ▼
   moveTeleport      moveTeleport   moveTeleport
   (TOGGLE)          (TOGGLE)       (TARGET_CHANGE)
   到 container      到 target       到新 target
```

### Teleport DOM 节点结构

```
原始位置 (container)
──────────────────────────────────────────────
  <!----teleport start---->   ← placeholder (el)
                              ← mainAnchor (anchor)
──────────────────────────────────────────────

目标位置 (target)
──────────────────────────────────────────────
  <!---->                      ← targetStart (vnode.targetStart)
                              ← 内容节点...
                              ← targetAnchor (vnode.targetAnchor)
──────────────────────────────────────────────
      ▲
      │           TeleportEndKey 标记
      │           用于跳过 teleport 内容搜索 nextSibling
```

### moveTeleport 移动逻辑

```
moveTeleport(vnode, container, anchor, moveType)
═══════════════════════════════════════════════════════════

moveType = TARGET_CHANGE (目标容器改变)
────────────────────────────────────────
  1. 将 targetAnchor 插入到新容器
     insert(vnode.targetAnchor!, container, parentAnchor)

moveType = REORDER (重排序)
────────────────────────────────────────
  1. 将 el (placeholder) 插入容器
     insert(el!, container, parentAnchor)

  2. 如果 teleport 启用且非重排序，移动子节点
     !isReorder || isTeleportDisabled
     → 遍历 children，逐个 move()

  3. 将 anchor (mainAnchor) 插入容器
     insert(anchor!, container, parentAnchor)
```

---

## 完整示例

### 基础用法 - 模态框

```vue
<template>
  <button @click="showModal = true">打开模态框</button>

  <Teleport to="body">
    <div v-if="showModal" class="modal">
      <div class="modal-content">
        <h2>模态框标题</h2>
        <p>这是模态框内容</p>
        <button @click="showModal = false">关闭</button>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { ref } from 'vue'
const showModal = ref(false)
</script>

<style>
.modal {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  justify-content: center;
  align-items: center;
}
.modal-content {
  background: white;
  padding: 20px;
  border-radius: 8px;
}
</style>
```

### 使用 disabled 属性

```vue
<template>
  <!-- disabled 为 true 时，内容保留在原位置 -->
  <Teleport to="#modal-container" :disabled="isMobile">
    <div class="modal">移动端模态框</div>
  </Teleport>

  <!-- 桌面端直接传送到目标容器 -->
  <div id="modal-container"></div>
</template>

<script setup>
import { ref } from 'vue'
const isMobile = ref(window.innerWidth < 768)
</script>
```

### 嵌套 Teleport

```vue
<template>
  <!-- 外层 Teleport - 传送到 body -->
  <Teleport to="body">
    <div class="outer-toast">
      <span>通知</span>

      <!-- 内层 Teleport - 传送到 #notification-area -->
      <Teleport to="#notification-area">
        <div class="inner-notification">
          嵌套的通知
        </div>
      </Teleport>
    </div>
  </Teleport>
</template>
```

### 直接传入 DOM 元素

```vue
<template>
  <Teleport :to="targetElement">
    <div>直接传送到元素</div>
  </Teleport>
</template>

<script setup>
import { ref, onMounted } from 'vue'
const targetElement = ref(null)

onMounted(() => {
  // 直接传入元素引用
  targetElement.value = document.getElementById('target')
})
</script>
```

---

## 关键源码解析

### 1. Teleport 类型定义

**文件**: `packages/runtime-core/src/components/Teleport.ts` 第 19-25 行

```typescript
export type TeleportVNode = VNode<RendererNode, RendererElement, TeleportProps>

export interface TeleportProps {
  to: string | RendererElement | null | undefined  // 目标容器
  disabled?: boolean                                  // 是否禁用传送
  defer?: boolean                                     // 是否延迟传送
}
```

**关键点**:
- `to` 支持两种形式：字符串选择器或直接的 DOM 元素引用
- `disabled` 为 true 时，内容保留在原始位置
- `defer` 用于配合 Suspense 实现延迟挂载

### 2. 判断 Teleport 是否禁用

**文件**: `packages/runtime-core/src/components/Teleport.ts` 第 33-34 行

```typescript
const isTeleportDisabled = (props: VNode['props']): boolean =>
  props && (props.disabled || props.disabled === '')
```

**关键点**:
- `disabled === ''` 支持 `<Teleport disabled>` 简写形式（empty attribute）

### 3. 解析目标容器

**文件**: `packages/runtime-core/src/components/Teleport.ts` 第 45-76 行

```typescript
const resolveTarget = <T = RendererElement>(
  props: TeleportProps | null,
  select: RendererOptions['querySelector'],
): T | null => {
  const targetSelector = props && props.to
  if (isString(targetSelector)) {
    // 字符串选择器形式：to="#id" 或 to=".class"
    if (!select) {
      // 渲染器不支持 querySelector
      __DEV__ && warn(...)
      return null
    }
    const target = select(targetSelector)  // 调用 querySelector
    if (__DEV__ && !target && !isTeleportDisabled(props)) {
      warn(`Failed to locate Teleport target with selector...`)
    }
    return target as T
  } else {
    // 直接元素引用形式
    if (__DEV__ && !targetSelector && !isTeleportDisabled(props)) {
      warn(`Invalid Teleport target: ${targetSelector}`)
    }
    return targetSelector as T
  }
}
```

**关键点**:
- 字符串形式：使用渲染器的 `querySelector` 查询
- 元素形式：直接使用传入的 DOM 元素
- 开发模式下，未找到目标会报警告（disabled 状态下不警告）

### 4. process 方法 - 首次挂载

**文件**: `packages/runtime-core/src/components/Teleport.ts` 第 78-312 行

**首次挂载 (n1 == null)** 第 178-202 行:

```typescript
if (n1 == null) {
  // 1. 在原始容器插入锚点
  const placeholder = (n2.el = __DEV__
    ? createComment('teleport start')
    : createText(''))
  const mainAnchor = (n2.anchor = __DEV__
    ? createComment('teleport end')
    : createText(''))
  insert(placeholder, container, anchor)
  insert(mainAnchor, container, anchor)

  // 2. 检查是否延迟挂载 (defer 或 Suspense)
  if (
    isTeleportDeferred(n2.props) ||
    (__FEATURE_SUSPENSE__ && parentSuspense && parentSuspense.pendingBranch)
  ) {
    queuePendingMount(n2)  // 延迟到 post 阶段执行
    return
  }

  // 3. disabled 状态：直接挂载到原始容器
  if (disabled) {
    mount(n2, container, mainAnchor)
    updateCssVars(n2, true)
  }

  // 4. 非 disabled：挂载到目标容器
  mountToTarget()
}
```

### 5. prepareAnchor - 创建目标容器锚点

**文件**: `packages/runtime-core/src/components/Teleport.ts` 第 568-588 行

```typescript
function prepareAnchor(
  target: RendererElement | null,
  vnode: TeleportVNode,
  createText: RendererOptions['createText'],
  insert: RendererOptions['insert'],
  anchor: RendererNode | null = null,
) {
  // 创建空文本节点作为锚点
  const targetStart = (vnode.targetStart = createText(''))
  const targetAnchor = (vnode.targetAnchor = createText(''))

  // 附加特殊标记，用于在 nextSibling 搜索时跳过 teleport 内容
  targetStart[TeleportEndKey] = targetAnchor

  if (target) {
    insert(targetStart, target, anchor)  // 插入到目标容器开头
    insert(targetAnchor, target, anchor) // 插入到目标容器结尾
  }

  return targetAnchor
}
```

**关键点**:
- `targetStart` 和 `targetAnchor` 是空文本节点
- `TeleportEndKey` 标记用于 renderer 中跳过 teleport 内容的 nextSibling 搜索
- 锚点确保后续节点能正确插入到 teleport 内容的前后

### 6. moveTeleport - 移动 DOM 节点

**文件**: `packages/runtime-core/src/components/Teleport.ts` 第 378-416 行

```typescript
function moveTeleport(
  vnode: VNode,
  container: RendererElement,
  parentAnchor: RendererNode | null,
  { o: { insert }, m: move }: RendererInternals,
  moveType: TeleportMoveTypes = TeleportMoveTypes.REORDER,
): void {
  // TARGET_CHANGE：移动 targetAnchor 到新容器
  if (moveType === TeleportMoveTypes.TARGET_CHANGE) {
    insert(vnode.targetAnchor!, container, parentAnchor)
  }

  const { el, anchor, shapeFlag, children, props } = vnode
  const isReorder = moveType === TeleportMoveTypes.REORDER

  // REORDER：移动 placeholder 到新位置
  if (isReorder) {
    insert(el!, container, parentAnchor)
  }

  // 移动子节点的条件：
  // 1. 非重排序场景 (TOGGLE)
  // 2. 重排序且 teleport 处于 disabled 状态
  if (!pendingMounts.has(vnode) && (!isReorder || isTeleportDisabled(props))) {
    if (shapeFlag & ShapeFlags.ARRAY_CHILDREN) {
      for (let i = 0; i < (children as VNode[]).length; i++) {
        move(
          (children as VNode[])[i],
          container,
          parentAnchor,
          MoveType.REORDER,
        )
      }
    }
  }

  // REORDER：移动 mainAnchor 到新位置
  if (isReorder) {
    insert(anchor!, container, parentAnchor)
  }
}
```

### 7. 状态切换处理

**文件**: `packages/runtime-core/src/components/Teleport.ts` 第 260-310 行

```typescript
if (disabled) {
  if (!wasDisabled) {
    // enabled → disabled：将内容移回原始容器
    moveTeleport(n2, container, mainAnchor, internals, TeleportMoveTypes.TOGGLE)
  } else {
    // 保持 disabled，但 to 属性可能变了，同步 to 属性
    if (n2.props && n1.props && n2.props.to !== n1.props.to) {
      n2.props.to = n1.props.to
    }
  }
} else {
  // target 目标改变
  if ((n2.props && n2.props.to) !== (n1.props && n1.props.to)) {
    const nextTarget = resolveTarget(n2.props, querySelector)
    if (nextTarget) {
      n2.target = nextTarget
      moveTeleport(n2, nextTarget, null, internals, TeleportMoveTypes.TARGET_CHANGE)
    }
  } else if (wasDisabled) {
    // disabled → enabled：将内容移到目标容器
    moveTeleport(n2, target, targetAnchor, internals, TeleportMoveTypes.TOGGLE)
  }
}
```

### 8. TeleportRemove - 卸载处理

**文件**: `packages/runtime-core/src/components/Teleport.ts` 第 315-366 行

```typescript
remove(
  vnode: VNode,
  parentComponent,
  parentSuspense,
  { um: unmount, o: { remove: hostRemove } },
  doRemove: boolean,
): void {
  // 清理延迟挂载任务
  const pendingMount = pendingMounts.get(vnode)
  if (pendingMount) {
    pendingMount.flags! |= SchedulerJobFlags.DISPOSED
    pendingMounts.delete(vnode)
  }

  // 移除目标容器中的节点
  if (target) {
    hostRemove(targetStart!)
    hostRemove(targetAnchor!)
  }

  // 移除原始容器的锚点
  doRemove && hostRemove(anchor!)

  // 递归卸载子节点
  if (!pendingMount && (disabled || target) && shapeFlag & ShapeFlags.ARRAY_CHILDREN) {
    for (let i = 0; i < (children as VNode[]).length; i++) {
      unmount((children as VNode[])[i], parentComponent, parentSuspense, shouldRemove)
    }
  }
}
```

### 9. TeleportEndKey - 跳过 teleport 内容搜索

**renderer.ts** 第 2411-2415 行:

```typescript
const el = hostNextSibling((vnode.anchor || vnode.el)!)
// teleported content can mess up nextSibling searches during patch so
// we need to skip them during nextSibling search
const teleportEnd = el && el[TeleportEndKey]
return teleportEnd ? hostNextSibling(teleportEnd) : el
```

**关键点**:
- 当在 teleport 节点内搜索 nextSibling 时
- 通过 `TeleportEndKey` 可以快速跳过整个 teleport 内容
- 避免遍历已经传送到其他位置的节点

### 10. 与渲染器集成

**renderer.ts** 第 459-471 行 - patch 阶段分发:

```typescript
} else if (shapeFlag & ShapeFlags.TELEPORT) {
  ;(type as typeof TeleportImpl).process(
    n1 as TeleportVNode,
    n2 as TeleportVNode,
    container,
    anchor,
    parentComponent,
    parentSuspense,
    namespace,
    slotScopeIds,
    optimized,
    internals,
  )
}
```

**renderer.ts** 第 2066-2068 行 - move 阶段分发:

```typescript
if (shapeFlag & ShapeFlags.TELEPORT) {
  ;(type as typeof TeleportImpl).move(vnode, container, anchor, internals)
  return
}
```

**renderer.ts** 第 2205-2212 行 - unmount 阶段分发:

```typescript
if (shapeFlag & ShapeFlags.TELEPORT) {
  ;(vnode.type as typeof TeleportImpl).remove(
    vnode,
    parentComponent,
    parentSuspense,
    internals,
    doRemove,
  )
}
```

---

## 概念快速参考

| 概念 | 说明 |
|------|------|
| `TeleportProps.to` | 目标容器，支持 CSS 选择器字符串或 DOM 元素 |
| `TeleportProps.disabled` | 为 true 时，内容保留在原始位置，不传送到目标 |
| `TeleportProps.defer` | 延迟挂载，配合 Suspense 使用 |
| `el` (placeholder) | 在原始容器中的占位注释节点 |
| `anchor` (mainAnchor) | 在原始容器中的结束锚点 |
| `targetStart` | 在目标容器开头的锚点 |
| `targetAnchor` | 在目标容器结尾的锚点 |
| `TeleportMoveTypes.TARGET_CHANGE` | 目标容器改变时的移动类型 |
| `TeleportMoveTypes.TOGGLE` | enabled/disabled 切换时的移动类型 |
| `TeleportMoveTypes.REORDER` | 重排序时的移动类型 |
| `TeleportEndKey` | 符号属性，用于跳过 teleport 内容的 nextSibling 搜索 |

---

## 面试题

### 1. Teleport 的 `to` 属性支持哪些形式？有什么区别？

**答案**:
`to` 属性支持两种形式：

1. **字符串选择器**：如 `to="#modal"`、`to=".container"`
   - 内部调用渲染器的 `querySelector` 方法查询 DOM
   - 必须确保目标元素在 Teleport 挂载前就存在于 DOM 中
   - 开发模式下，目标不存在会报警告

2. **DOM 元素引用**：如 `:to="document.body"`
   - 直接使用传入的 DOM 元素作为目标容器
   - 可以在 `onMounted` 后获取元素再传入
   - 适用于动态创建的目标容器

### 2. Teleport 如何处理 disabled 状态切换？

**答案**:
状态切换通过 `moveTeleport` 函数处理：

- **enabled → disabled** (`TOGGLE` 类型)：
  1. 将 `targetAnchor` 从目标容器移出
  2. 将 `el` (placeholder) 移入原始容器
  3. 遍历所有子节点，调用 `move()` 移入原始容器
  4. 将 `anchor` (mainAnchor) 移入原始容器

- **disabled → enabled** (`TOGGLE` 类型)：
  1. 将 `el` (placeholder) 保持不动
  2. 遍历所有子节点，调用 `move()` 移入目标容器
  3. 将 `anchor` (mainAnchor) 保持不动

### 3. Teleport 的锚点系统是如何工作的？为什么要创建锚点？

**答案**:
Teleport 创建两套锚点：

**原始容器锚点**：
- `el` (placeholder)：`<!--teleport start-->` 或空文本
- `anchor` (mainAnchor)：`<!--teleport end-->` 或空文本
- 作用：标记 teleport 内容在原始容器中的位置范围

**目标容器锚点**：
- `targetStart`：插入到目标容器开头
- `targetAnchor`：插入到目标容器结尾
- `TeleportEndKey` 标记：用于 renderer 的 nextSibling 搜索跳过

**锚点的作用**：
1. 定位插入点：新内容可以插入到锚点前后
2. 标记范围：便于 moveTeleport 移动整个区块
3. 跳过搜索：nextSibling 搜索通过 TeleportEndKey 跳过 teleport 内容

### 4. Teleport 与 Suspense 是如何集成的？

**答案**:
集成体现在延迟挂载机制：

1. **检测延迟条件**：
   ```typescript
   if (
     isTeleportDeferred(n2.props) ||
     (parentSuspense && parentSuspense.pendingBranch)
   ) {
     queuePendingMount(n2)  // 延迟到 post 阶段
     return
   }
   ```

2. **延迟挂载队列**：
   - `pendingMounts` WeakMap 存储待执行的挂载任务
   - 使用 `queuePostRenderEffect` 在 post 阶段执行
   - 确保 Suspense 的内容解析完成后再进行 teleport

3. **pendingMount 处理**：
   - 在更新阶段，如果发现旧的 vnode 有待执行的任务
   - 标记任务为 DISPOSED，并创建新的挂载任务
   - 避免过时任务被执行

### 5. 为什么 Teleport 内容的 nextSibling 搜索需要特殊处理？

**答案**:
因为 Teleport 会将内容传送到其他 DOM 位置，但 vnode 树结构保持不变。这会导致 nextSibling 搜索问题：

**问题场景**：
```
原始 DOM 结构：
<div>A</div>
<teleport>
  <div>B</div>  ← 实际在 #modal 中
</teleport>
<div>C</div>
```

当从 `<div>A</div>` 找 nextSibling 时，应该得到 `<div>C</div>`，但如果直接遍历会错误地找到 `<div>B</div>`（因为它在 vnode 树中是下一个兄弟节点）。

**解决方案**：
1. `prepareAnchor()` 在 `targetStart` 上附加 `TeleportEndKey` 指向 `targetAnchor`
2. `getNextHostNode()` 检测到 `TeleportEndKey` 时，跳过到 `targetAnchor` 的下一个兄弟

```typescript
const teleportEnd = el && el[TeleportEndKey]
return teleportEnd ? hostNextSibling(teleportEnd) : el
```

这样搜索可以正确跳过 teleport 内容范围。
