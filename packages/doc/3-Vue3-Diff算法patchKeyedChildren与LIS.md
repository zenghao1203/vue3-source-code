# Vue3 Diff 算法：patchKeyedChildren 与 LIS

## 一、概述

Vue3 的 `patchKeyedChildren` 是 Virtual DOM Diff 算法的核心，负责高效地比对两组带 key 的子节点列表，找出最小 DOM 操作来完成更新。

**核心价值**：通过五步策略 + 最长递增子序列（LIS），将 DOM 操作的复杂度从 O(n²) 降低到 O(n log n)。

**深度等级**：🌲 深入

**前置知识**：
- 了解 Vue3 Virtual DOM 基本概念（VNode）
- 理解 key 的作用与重要性
- 熟悉数组的常用操作

---

## 二、核心流程

Vue3 的 Diff 算法采用**五步策略**，整体流程如下：

```
旧 children: [a, b, c, d, e]
新 children: [a, b, e, d, c, f]

┌─────────────────────────────────────────┐
│  Step 1: 从头部同步 (sync from start)    │
│  a → a ✓  b → b ✓  c → e ✗             │
│         ↓                               │
│  [a, b] 已匹配，i = 2                   │
└─────────────────────────────────────────┘
                  ↓
┌─────────────────────────────────────────┐
│  Step 2: 从尾部同步 (sync from end)      │
│  e → f ✗  d → c ✗  停止                │
│  (无尾部匹配)                           │
└─────────────────────────────────────────┘
                  ↓
┌─────────────────────────────────────────┐
│  Step 3/4: 判断是纯新增还是纯删除        │
│  i=2, e1=4, e2=5                       │
│  既不是纯新增也不是纯删除 → Step 5       │
└─────────────────────────────────────────┘
                  ↓
┌─────────────────────────────────────────┐
│  Step 5: 未知序列处理 (key map + LIS)   │
│  旧未知部分: [c, d, e]                  │
│  新未知部分: [e, d, c, f]               │
│         ↓                               │
│  1. keyToNewIndexMap: {e→2,d→3,c→4,f→5}│
│  2. newIndexToOldIndexMap: [5,4,3,0]    │
│  3. LIS 计算找最长递增子序列            │
│  4. 逆序移动 + mount 新增                │
└─────────────────────────────────────────┘
                  ↓
         完成更新: [a, b, e, d, c, f]
```

### 2.1 五步策略详解

#### Step 1 & 2：头部/尾部同步（双端遍历）

```typescript
// 源码位置: renderer.ts:1820-1871

// 1. sync from start
while (i <= e1 && i <= e2) {
  if (isSameVNodeType(n1, n2)) {
    patch(n1, n2, ...)  // 匹配，递归更新
  } else {
    break  // 不匹配，停止
  }
  i++
}

// 2. sync from end
while (i <= e1 && i <= e2) {
  if (isSameVNodeType(n1, n2)) {
    patch(n1, n2, ...)
  } else {
    break
  }
  e1--
  e2--
}
```

**图解**：
```
旧: [a, b, c, d, e]
新: [a, b, e, d, c, f]

Step 1 (头部):
  c1[0]=a vs c2[0]=a → match, patch, i=1
  c1[1]=b vs c2[1]=b → match, patch, i=2
  c1[2]=c vs c2[2]=e → mismatch, break

Step 2 (尾部):
  c1[4]=e vs c2[5]=f → mismatch, break
  (无尾部匹配)

结果: i=2, 待处理旧 [c,d,e]，新 [e,d,c,f]
```

#### Step 3 & 4：纯新增/纯删除

```typescript
// 源码位置: renderer.ts:1873-1915

// 3. common sequence + mount
if (i > e1) {
  if (i <= e2) {
    // 旧数组已全部匹配，新数组还有剩余 → 纯新增
    // 批量 mount 新节点
    while (i <= e2) {
      patch(null, c2[i], container, anchor, ...)
      i++
    }
  }
}

// 4. common sequence + unmount
else if (i > e2) {
  // 新数组已全部匹配，旧数组还有剩余 → 纯删除
  while (i <= e1) {
    unmount(c1[i], ...)
    i++
  }
}
```

**图解**：
```
纯新增示例:
旧: [a, b]
新: [a, b, c, d]
  → i=2, e1=1, e2=3
  → i > e1 (2 > 1)，进入 Step 3
  → mount c, d

纯删除示例:
旧: [a, b, c, d]
新: [a, b]
  → i=2, e1=3, e2=1
  → i > e2 (2 > 1)，进入 Step 4
  → unmount c, d
```

#### Step 5：未知序列处理（核心难点）

当头部和尾部同步完成后，如果两边都有剩余，则进入最复杂的 Step 5。

---

## 三、完整示例

### 示例：`[a, b, c, d, e]` → `[a, b, e, d, c, f]`

#### 初始状态

```
旧 children (c1): [a, b, c, d, e]  indices: 0, 1, 2, 3, 4
新 children (c2): [a, b, e, d, c, f]  indices: 0, 1, 2, 3, 4, 5
```

#### Step 1: 从头部同步

```
i = 0, e1 = 4, e2 = 5

比较 c1[0] vs c2[0]: a → a ✓ 同类型，patch
比较 c1[1] vs c2[1]: b → b ✓ 同类型，patch
比较 c1[2] vs c2[2]: c → e ✗ 不同类型，break

结果: i = 2 (已处理 2 个节点)
```

#### Step 2: 从尾部同步

```
i = 2, e1 = 4, e2 = 5

比较 c1[4] vs c2[5]: e → f ✗ 不同类型，break
比较 c1[3] vs c2[4]: d → c ✗ 不同类型，break
(无尾部匹配)

结果: 继续下一步
```

#### Step 3/4: 判断是新增还是删除

```
i = 2, e1 = 4, e2 = 5

i > e1?  No (2 > 4 = false)
i > e2?  No (2 > 5 = false)

进入 Step 5: 未知序列处理
```

#### Step 5.1: 构建 keyToNewIndexMap

```
遍历新 children 的未知部分 [i..e2] = [2..5]

c2[2] = e, key = 'e'  → keyToNewIndexMap.set('e', 2)
c2[3] = d, key = 'd'  → keyToNewIndexMap.set('d', 3)
c2[4] = c, key = 'c'  → keyToNewIndexMap.set('c', 4)
c2[5] = f, key = 'f'  → keyToNewIndexMap.set('f', 5)

结果: { 'e' → 2, 'd' → 3, 'c' → 4, 'f' → 5 }

查询复杂度: O(1) — 这是 MAP 的核心优势！
```

#### Step 5.2: 构建 newIndexToOldIndexMap

```
toBePatched = e2 - s2 + 1 = 5 - 2 + 1 = 4
newIndexToOldIndexMap = [0, 0, 0, 0]  (长度为 4)
                      索引: 0  1  2  3
                      对应新位置: 2  3  4  5

遍历旧 children 的未知部分 [s1..e1] = [2..4]

c1[2] = c, key = 'c'
  newIndex = keyToNewIndexMap.get('c') = 4
  newIndexToOldIndexMap[4 - 2] = newIndexToOldIndexMap[2] = 2 + 1 = 3

c1[3] = d, key = 'd'
  newIndex = keyToNewIndexMap.get('d') = 3
  newIndexToOldIndexMap[3 - 2] = newIndexToOldIndexMap[1] = 3 + 1 = 4

c1[4] = e, key = 'e'
  newIndex = keyToNewIndexMap.get('e') = 2
  newIndexToOldIndexMap[2 - 2] = newIndexToOldIndexMap[0] = 4 + 1 = 5

结果: newIndexToOldIndexMap = [5, 4, 3, 0]
含义解释:
  位置 0 (新 children 位置 2 → e): 旧位置 4 + 1 = 5
  位置 1 (新 children 位置 3 → d): 旧位置 3 + 1 = 4
  位置 2 (新 children 位置 4 → c): 旧位置 2 + 1 = 3
  位置 3 (新 children 位置 5 → f): 0 表示新增节点
```

**关键设计：+1 偏移量的作用**

```
为什么要 +1？

因为 oldIndex = 0 是特殊值，表示"新节点在旧 children 中没有对应"

如果不用 +1，数组中出现 0 无法区分是"旧位置 0"还是"无对应"

使用 +1 后:
  - newIndexToOldIndexMap[i] = 0 → 新增节点
  - newIndexToOldIndexMap[i] = k+1 → 旧位置是 k
```

#### Step 5.3: 判断是否需要移动 (moved 标志)

```typescript
// 源码位置: renderer.ts:1946-1989

let moved = false
let maxNewIndexSoFar = 0

for (i = s1; i <= e1; i++) {
  const prevChild = c1[i]
  let newIndex = keyToNewIndexMap.get(prevChild.key)

  if (newIndex !== undefined) {
    if (newIndex >= maxNewIndexSoFar) {
      maxNewIndexSoFar = newIndex  // 保持递增，不移动
    } else {
      moved = true  // 出现递减，需要移动
    }
  }
}
```

**图解 moved 计算**：
```
newIndex 序列: [4, 3, 2]  (e, d, c 在新 children 中的位置)

maxNewIndexSoFar 变化:
  4 ≥ 0 → max = 4
  3 ≥ 4? No → moved = true
  2 ≥ 4? No → moved = true

结果: moved = true
含义: e, d, c 的相对顺序发生了变化
```

#### Step 5.4: 计算 LIS (Longest Increasing Subsequence)

```typescript
// 源码位置: renderer.ts:2005-2009

const increasingNewIndexSequence = moved
  ? getSequence(newIndexToOldIndexMap)
  : EMPTY_ARR
```

**LIS 输入**：`newIndexToOldIndexMap = [5, 4, 3, 0]`

```
跳过 0（新增节点），参与 LIS 的序列: [5, 4, 3]

[5, 4, 3] 的 LIS 分析:
  - 5 > 4 > 3，是严格递减的
  - 不存在递增子序列长度 > 1
  - LIS = [5] 或 [4] 或 [3]，长度 = 1

Vue3 LIS 算法 (Patience Sorting + Binary Search) 结果:
  increasingNewIndexSequence = [2]

含义: 索引 2 对应的位置 (新 children 位置 4，即节点 c) 不需要移动
```

#### Step 5.5: 逆序移动 + Mount 新增

```typescript
// 源码位置: renderer.ts:2010-2044

j = increasingNewIndexSequence.length - 1  // j = 0
for (i = toBePatched - 1; i >= 0; i--) {  // i = 3, 2, 1, 0
  const nextIndex = s2 + i  // 对应新 children 的位置
  const nextChild = c2[nextIndex]
  const anchor = nextIndex + 1 < l2 ? c2[nextIndex + 1].el : parentAnchor

  if (newIndexToOldIndexMap[i] === 0) {
    // 新增节点 → mount
    patch(null, nextChild, container, anchor, ...)
  } else if (moved) {
    // 需要移动的节点
    if (j < 0 || i !== increasingNewIndexSequence[j]) {
      move(nextChild, container, anchor, MoveType.REORDER)
    } else {
      j--  // 跳过 LIS 中的稳定节点
    }
  }
}
```

**逆序遍历图解**：
```
从后往前遍历 (保证 anchor 正确):

i = 3 (新位置 5 → f):
  newIndexToOldIndexMap[3] = 0 → mount f
  anchor = parentAnchor (末尾)

i = 2 (新位置 4 → c):
  newIndexToOldIndexMap[2] = 3 ≠ 0
  i = 2, increasingNewIndexSequence[0] = 2
  i === 2 → 在 LIS 中 → j-- = -1 → 不移动

i = 1 (新位置 3 → d):
  newIndexToOldIndexMap[1] = 4 ≠ 0
  j = -1 < 0 → 不在 LIS 中 → move d 到 anchor (c.el) 前面

i = 0 (新位置 2 → e):
  newIndexToOldIndexMap[0] = 5 ≠ 0
  j = -1 < 0 → 不在 LIS 中 → move e 到 anchor (d.el) 前面

最终 DOM 操作顺序:
  1. mount f (在 parentAnchor)
  2. (c 不动)
  3. move d 到 c 前面
  4. move e 到 d 前面

最终结果: [a, b, e, d, c, f] ✓
```

---

## 四、关键源码解析

### 4.1 patchKeyedChildren 函数签名

```typescript
// 源码位置: renderer.ts:1804-1814

const patchKeyedChildren = (
  c1: VNode[],           // 旧 children
  c2: VNodeArrayChildren, // 新 children
  container: RendererElement,
  parentAnchor: RendererNode | null,
  parentComponent: ComponentInternalInstance | null,
  parentSuspense: SuspenseBoundary | null,
  namespace: ElementNamespace,
  slotScopeIds: string[] | null,
  optimized: boolean,
) => {
```

### 4.2 五步策略完整实现

```typescript
// 源码位置: renderer.ts:1815-2046

let i = 0
const l2 = c2.length
let e1 = c1.length - 1 // prev ending index
let e2 = l2 - 1 // next ending index

// =============================================
// Step 1: 从头部同步
// =============================================
while (i <= e1 && i <= e2) {
  const n1 = c1[i]
  const n2 = c2[i] = optimized ? cloneIfMounted(c2[i]) : normalizeVNode(c2[i])
  if (isSameVNodeType(n1, n2)) {
    patch(n1, n2, container, null, parentComponent, parentSuspense,
          namespace, slotScopeIds, optimized)
  } else {
    break
  }
  i++
}

// =============================================
// Step 2: 从尾部同步
// =============================================
while (i <= e1 && i <= e2) {
  const n1 = c1[e1]
  const n2 = c2[e2] = optimized ? cloneIfMounted(c2[e2]) : normalizeVNode(c2[e2])
  if (isSameVNodeType(n1, n2)) {
    patch(n1, n2, container, null, parentComponent, parentSuspense,
          namespace, slotScopeIds, optimized)
  } else {
    break
  }
  e1--
  e2--
}

// =============================================
// Step 3: 纯新增 (旧 children 已全部处理完)
// =============================================
if (i > e1) {
  if (i <= e2) {
    const nextPos = e2 + 1
    const anchor = nextPos < l2 ? c2[nextPos].el : parentAnchor
    while (i <= e2) {
      patch(null, c2[i], container, anchor, parentComponent,
            parentSuspense, namespace, slotScopeIds, optimized)
      i++
    }
  }
}
// =============================================
// Step 4: 纯删除 (新 children 已全部处理完)
// =============================================
else if (i > e2) {
  while (i <= e1) {
    unmount(c1[i], parentComponent, parentSuspense, true)
    i++
  }
}
// =============================================
// Step 5: 未知序列 (两边都有剩余)
// =============================================
else {
  const s1 = i // 旧起始索引
  const s2 = i // 新起始索引

  // 5.1 构建 key → newIndex 的 Map (O(1) 查询)
  const keyToNewIndexMap: Map<PropertyKey, number> = new Map()
  for (i = s2; i <= e2; i++) {
    const nextChild = c2[i] = optimized
      ? cloneIfMounted(c2[i])
      : normalizeVNode(c2[i])
    if (nextChild.key != null) {
      keyToNewIndexMap.set(nextChild.key, i)
    }
  }

  // 5.2 遍历旧 children，匹配并构建 newIndexToOldIndexMap
  let j
  let patched = 0
  const toBePatched = e2 - s2 + 1
  let moved = false
  let maxNewIndexSoFar = 0
  const newIndexToOldIndexMap = new Array(toBePatched)
  for (i = 0; i < toBePatched; i++) newIndexToOldIndexMap[i] = 0

  for (i = s1; i <= e1; i++) {
    const prevChild = c1[i]
    if (patched >= toBePatched) {
      unmount(prevChild, parentComponent, parentSuspense, true)
      continue
    }
    let newIndex
    if (prevChild.key != null) {
      newIndex = keyToNewIndexMap.get(prevChild.key)
    } else {
      // 无 key 的节点，尝试找同类型节点
      for (j = s2; j <= e2; j++) {
        if (newIndexToOldIndexMap[j - s2] === 0 &&
            isSameVNodeType(prevChild, c2[j])) {
          newIndex = j
          break
        }
      }
    }
    if (newIndex === undefined) {
      unmount(prevChild, parentComponent, parentSuspense, true)
    } else {
      // +1 偏移：0 表示新增，否则表示旧数组位置+1
      newIndexToOldIndexMap[newIndex - s2] = i + 1
      if (newIndex >= maxNewIndexSoFar) {
        maxNewIndexSoFar = newIndex
      } else {
        moved = true
      }
      patch(prevChild, c2[newIndex], container, null, parentComponent,
            parentSuspense, namespace, slotScopeIds, optimized)
      patched++
    }
  }

  // 5.3 计算 LIS，最小化移动
  const increasingNewIndexSequence = moved
    ? getSequence(newIndexToOldIndexMap)
    : EMPTY_ARR

  // 5.4 逆序遍历，执行移动和新增
  j = increasingNewIndexSequence.length - 1
  for (i = toBePatched - 1; i >= 0; i--) {
    const nextIndex = s2 + i
    const nextChild = c2[nextIndex]
    const anchor = nextIndex + 1 < l2
      ? c2[nextIndex + 1].el
      : parentAnchor

    if (newIndexToOldIndexMap[i] === 0) {
      // 新增
      patch(null, nextChild, container, anchor, parentComponent,
            parentSuspense, namespace, slotScopeIds, optimized)
    } else if (moved) {
      // 移动：不在 LIS 中的节点需要移动
      if (j < 0 || i !== increasingNewIndexSequence[j]) {
        move(nextChild, container, anchor, MoveType.REORDER)
      } else {
        j--
      }
    }
  }
}
```

### 4.3 getSequence 函数 (LIS 算法)

```typescript
// 源码位置: renderer.ts:2566-2605

/**
 * 计算最长递增子序列 (Longest Increasing Subsequence)
 * 使用 Patience Sorting + Binary Search
 * 时间复杂度: O(n log n)
 *
 * @param arr - 输入数组
 * @returns LIS 的索引数组
 */
function getSequence(arr: number[]): number[] {
  const p = arr.slice()      // 记录每个位置的"前驱"索引
  const result = [0]          // 初始化：第一个元素的索引
  let i, j, u, v, c
  const len = arr.length

  for (i = 0; i < len; i++) {
    const arrI = arr[i]
    if (arrI !== 0) {         // 0 表示新增节点，跳过
      j = result[result.length - 1]
      if (arr[j] < arrI) {
        // 当前值比栈顶大：扩展递增序列
        p[i] = j
        result.push(i)
        continue
      }

      // 二分查找：找最小的且 >= arrI 的位置
      u = 0
      v = result.length - 1
      while (u < v) {
        c = (u + v) >> 1
        if (arr[result[c]] < arrI) {
          u = c + 1
        } else {
          v = c
        }
      }

      // 替换：保持 result 单调递增
      if (arrI < arr[result[u]]) {
        if (u > 0) {
          p[i] = result[u - 1]
        }
        result[u] = i
      }
    }
  }

  // 回溯：重建 LIS 索引序列
  u = result.length
  v = result[u - 1]
  while (u-- > 0) {
    result[u] = v
    v = p[v]
  }
  return result
}
```

### 4.4 isSameVNodeType 判断

```typescript
// 源码位置: vnode.ts:392-405

export function isSameVNodeType(n1: VNode, n2: VNode): boolean {
  // HMR 相关检查
  if (__DEV__ && n2.shapeFlag & ShapeFlags.COMPONENT && n1.component) {
    const dirtyInstances = hmrDirtyComponents.get(n2.type as ConcreteComponent)
    if (dirtyInstances && dirtyInstances.has(n1.component)) {
      return false
    }
  }
  // 核心判断：type 和 key 都相同
  return n1.type === n2.type && n1.key === n2.key
}
```

---

## 五、概念速查表

| 概念 | 含义 | 源码位置 |
|------|------|----------|
| `patchKeyedChildren` | Diff 算法主函数，比对两组带 key 的 children | `renderer.ts:1804` |
| `keyToNewIndexMap` | Map 结构，key → newIndex，实现 O(1) 查询 | `renderer.ts:1926` |
| `newIndexToOldIndexMap` | 数组，newIndex → oldIndex+1，+1 区分新增 | `renderer.ts:1956` |
| `getSequence` | 计算最长递增子序列 (LIS) | `renderer.ts:2566` |
| `isSameVNodeType` | 判断两个 VNode 是否同类型 (type + key) | `vnode.ts:392` |
| `MoveType.REORDER` | 移动类型标记，用于区分移动操作 | `renderer.ts:289` |
| `moved` 标志 | 判断是否有节点需要移动 | `renderer.ts:1948` |
| `increasingNewIndexSequence` | LIS 结果，表示不需要移动的位置 | `renderer.ts:2007` |

---

## 六、核心设计思想

### 6.1 为什么用双端遍历？

```
优势:
  1. 快速跳过已匹配的部分，减少比较次数
  2. 将复杂问题缩小到最小范围

示例:
  旧: [a, b, c, d, e]
  新: [a, b, x, y, z]

  头部同步 → 快速匹配 a, b
  尾部同步 → 无匹配
  只需要处理 [c, d, e] vs [x, y, z]
```

### 6.2 为什么 +1 偏移量？

```
问题: 如何区分"旧位置 0"和"无对应节点"？

方案:
  - 不用偏移: newIndexToOldIndexMap[i] = 0 → 二义性
  - 使用偏移: newIndexToOldIndexMap[i] = oldIndex + 1
    - 0 → 无对应 (新增)
    - k+1 → 旧位置是 k
```

### 6.3 为什么逆序遍历？

```
原因: anchor 的计算依赖于已处理节点的 el

示例:
  处理顺序: f, c, d, e
  - f: anchor = parentAnchor (最末尾)
  - c: anchor = f.el
  - d: anchor = c.el
  - e: anchor = d.el

如果正序遍历:
  处理顺序: e, d, c, f
  - e: anchor = d.el (d 还没处理!)
  结果错误

逆序确保:
  1. 新增节点在 anchor 前面正确插入
  2. 移动节点能正确找到目标位置
```

### 6.4 LIS 的关键洞察

```
核心思想:
  如果一个节点在新 children 中的位置相对顺序与旧 children 相同，
  则该节点不需要 DOM 移动。

如何判断"相对顺序相同"？
  → newIndexToOldIndexMap 值递增

图解:
  旧 children:     [c, d, e]  位置: 2, 3, 4
  新 children:     [e, d, c]  位置: 2, 3, 4

  newIndexToOldIndexMap:
    e: 新位置 2, 旧位置 4 → 5
    d: 新位置 3, 旧位置 3 → 4
    c: 新位置 4, 旧位置 2 → 3

  值序列: [5, 4, 3] → 递减 → 都需要移动

  旧 children:     [c, d, e]  位置: 2, 3, 4
  新 children:     [c, d, e]  位置: 2, 3, 4

  newIndexToOldIndexMap:
    c: 新位置 2, 旧位置 2 → 3
    d: 新位置 3, 旧位置 3 → 4
    e: 新位置 4, 旧位置 4 → 5

  值序列: [3, 4, 5] → 递增 → 都不需要移动
```

---

## 七、总结

Vue3 的 Diff 算法通过**五步策略**和**最长递增子序列**，实现了高效的 DOM 更新：

1. **双端遍历**快速缩小问题范围
2. **keyToNewIndexMap** 实现 O(1) 查找
3. **+1 偏移**巧妙区分新增和移动
4. **LIS 算法**找出不需要移动的稳定节点
5. **逆序遍历**确保 anchor 计算正确

核心复杂度从 O(n²) 降低到 **O(n log n)**，DOM 操作次数最小化。

---

## 八、高频面试题

### Q1: Vue3 Diff 算法的五步策略是什么？

**答案要点**：
1. 从头部同步匹配
2. 从尾部同步匹配
3. 纯新增处理（旧数组已处理完）
4. 纯删除处理（新数组已处理完）
5. 未知序列处理（两边都有剩余，用 key map + LIS）

**详细解释**：
```
旧: [a, b, c, d, e]
新: [a, b, x, y, c, d]

Step 1: 头部 → a, b 匹配
Step 2: 尾部 → c, d 匹配
Step 3/4: 都不是纯新增或纯删除
Step 5: 未知部分 [e] vs [x, y] → x, y 是新增，e 是删除
```

---

### Q2: keyToNewIndexMap 和 newIndexToOldIndexMap 的区别和作用？

**答案要点**：
- `keyToNewIndexMap`: Map<key, newIndex>，从旧节点查新位置
- `newIndexToOldIndexMap`: Array，索引是 newIndex-s2，值是 oldIndex+1

**详细解释**：
```
新 children: [e, d, c, f]  位置 2, 3, 4, 5
keyToNewIndexMap: { e→2, d→3, c→4, f→5 }

遍历旧 children [c, d, e]:
  c: newIndex = 4 → newIndexToOldIndexMap[4-2] = 2+1 = 3
  d: newIndex = 3 → newIndexToOldIndexMap[3-2] = 3+1 = 4
  e: newIndex = 2 → newIndexToOldIndexMap[2-2] = 4+1 = 5

newIndexToOldIndexMap = [5, 4, 3, 0]
                        索引: 0  1  2  3
                        对应新位置: 2  3  4  5
```

---

### Q3: 为什么 newIndexToOldIndexMap 要使用 +1 偏移？

**答案要点**：
- 0 是特殊值，表示"新节点无对应旧节点（新增）"
- 如果不用偏移，无法区分"旧位置 0"和"无对应"

**详细解释**：
```
方案 A (不用偏移): newIndexToOldIndexMap[i] = oldIndex
  - 值为 0 → 可能是"旧位置 0"，也可能是"无对应"
  - 二义性！

方案 B (使用偏移): newIndexToOldIndexMap[i] = oldIndex + 1
  - 值为 0 → 明确表示"新增节点"
  - 值为 k+1 → 旧位置是 k

这个设计简洁又优雅！
```

---

### Q4: LIS 算法在 Diff 中的作用是什么？如何最小化 DOM 移动？

**答案要点**：
- LIS 找出 newIndexToOldIndexMap 中值递增的位置
- 这些位置对应的节点相对顺序未变，不需要 DOM 移动
- 只移动不在 LIS 中的节点

**详细解释**：
```
newIndexToOldIndexMap = [5, 4, 3, 0]

值序列 [5, 4, 3] 是递减的，不存在递增子序列
所以 LIS 长度为 1，意味着只有 1 个节点可以不移动

对比:
  newIndexToOldIndexMap = [3, 4, 5]  (递增)
  LIS = [0, 1, 2]  → 3 个节点都不需要移动！

这就是为什么要尽量保持节点的相对顺序！
```

---

### Q5: 为什么逆序遍历 (从后往前处理) 节点？

**答案要点**：
- anchor（锚点）依赖于已处理节点的 el
- 逆序确保处理时目标位置已经存在对应的 DOM 节点

**详细解释**：
```
从后往前处理: f → c → d → e
  - f: anchor = parentAnchor (最末尾，已确定)
  - c: anchor = f.el (f 已处理)
  - d: anchor = c.el (c 已处理)
  - e: anchor = d.el (d 已处理)

从前往后处理: e → d → c → f  (错误)
  - e: anchor = d.el (d 还没处理！)
  - d: anchor = c.el (c 还没处理！)
  - ...
  结果: anchor 无效！
```
