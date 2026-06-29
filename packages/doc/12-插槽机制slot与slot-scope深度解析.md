# Vue3 插槽机制 (Slot) 深度解析

## 概述

Vue3 的插槽机制是一种组件间内容分发的核心能力，允许父组件向子组件传递模板片段（VNode），由子组件在指定位置渲染。本文深入分析 Vue3 slot 机制的实现原理。

### 插槽的三种类型

| 类型 | 描述 | 示例 |
|------|------|------|
| **默认插槽** | 没有指定 name 的插槽 | `<Comp>content</Comp>` 在子组件 `<slot/>` 处渲染 |
| **具名插槽** | 通过 `v-slot:name` 或 `#name` 指定 | `<Comp #header>title</Comp>` |
| **作用域插槽** | 子组件通过插槽向父组件传递数据 | `<Comp v-slot="{ item }">{{ item }}</Comp>` |

### 核心数据结构

```
父组件                    插槽出口 (<slot/>)                子组件
┌─────────────┐          ┌─────────────────┐          ┌─────────────┐
│ $slots      │─────────▶│ renderSlot()    │◀─────────│ slots{}     │
│ - default   │          │ 返回 VNode Fragment │         │ - default  │
│ - header   │          │ 合并 fallback    │          │ - footer   │
│ - footer   │          └─────────────────┘          └─────────────┘
└─────────────┘
```

---

## 一、核心流程与 ASCII 图解

### 1.1 插槽编译与渲染完整流程

```
┌─────────────────────────────────────────────────────────────────────┐
│                        插槽完整生命周期                               │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  【编译阶段】                                                         │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────────────┐   │
│  │ 父组件模板    │───▶│ v-slot 编译   │───▶│ 生成 slots 对象       │   │
│  │ <Comp>      │    │ buildSlots() │    │ { default: fn,       │   │
│  │   <div>hi</div>│  │ transform    │    │   header: fn }       │   │
│  │ </Comp>      │    │ vSlot.ts     │    │ + _ = SlotFlags.STABLE│  │
│  └──────────────┘    └──────────────┘    └──────────────────────┘   │
│                                                                     │
│  【VNode 创建阶段】                                                   │
│  ┌──────────────────┐    ┌──────────────────┐                       │
│  │ createVNode()    │───▶│ normalizeChildren│                       │
│  │ shapeFlag |=     │    │ 设置 SLOTS_CHILDREN │                     │
│  │ SLOTS_CHILDREN   │    │ 关联 _ctx        │                       │
│  └──────────────────┘    └──────────────────┘                       │
│                                                                     │
│  【子组件渲染阶段】                                                    │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────────────┐  │
│  │ <slot/> 编译 │───▶│ renderSlot() │───▶│ 调用 slot fn          │  │
│  │ RENDER_SLOT  │    │              │    │ 获取 VNode[]          │  │
│  └──────────────┘    └──────────────┘    └──────────────────────┘  │
│                           │                                        │
│                           ▼                                        │
│                    ┌──────────────┐                                │
│                    │ 处理 fallback │                                │
│                    │ (无插槽内容时) │                                │
│                    └──────────────┘                                │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### 1.2 插槽出口 (Slot Outlet) 渲染原理

```
                    ┌─────────────────────────────────────┐
                    │         子组件渲染 <slot/>           │
                    │                                     │
                    │  ┌───────────────────────────────┐  │
                    │  │     renderSlot(slots, name,   │  │
                    │  │              props, fallback) │  │
                    │  └───────────────────────────────┘  │
                    │                  │                   │
                    │                  ▼                   │
                    │  ┌───────────────────────────────┐  │
                    │  │ 1. 获取 slot(name) 函数       │  │
                    │  │    slot = slots['header']     │  │
                    │  └───────────────────────────────┘  │
                    │                  │                   │
                    │                  ▼                   │
                    │  ┌───────────────────────────────┐  │
                    │  │ 2. 调用 slot(props)            │  │
                    │  │    传递作用域数据               │  │
                    │  │    slot({ item: 'data' })      │  │
                    │  └───────────────────────────────┘  │
                    │                  │                   │
                    │                  ▼                   │
                    │  ┌───────────────────────────────┐  │
                    │  │ 3. ensureValidVNode()         │  │
                    │  │    验证返回的 VNode 有效性     │  │
                    │  └───────────────────────────────┘  │
                    │                  │                   │
                    │          ┌───────┴───────┐          │
                    │          ▼               ▼          │
                    │    ┌──────────┐    ┌───────────┐   │
                    │    │ 有内容    │    │ 无内容     │   │
                    │    │ 返回 VNode│    │ 返回 fallback │
                    │    └──────────┘    └───────────┘   │
                    └─────────────────────────────────────┘
```

### 1.3 作用域插槽数据流

```
┌──────────────────────────────────────────────────────────────────┐
│                    作用域插槽数据流                                │
├──────────────────────────────────────────────────────────────────┤
│                                                                  │
│  子组件定义插槽出口:                                               │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │ <slot :item="item" :index="index" />                      │  │
│  └────────────────────────────────────────────────────────────┘  │
│                              │                                    │
│                              ▼                                    │
│  编译生成:                                                        │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │ renderSlot(slots, "default", { item, index }, fallback)   │  │
│  └────────────────────────────────────────────────────────────┘  │
│                              │                                    │
│                              ▼                                    │
│  父组件作用域插槽:                                                 │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │ <List v-slot="{ item, index }">                          │  │
│  │   <div>{{ item }} - {{ index }}</div>                     │  │
│  │ </List>                                                   │  │
│  └────────────────────────────────────────────────────────────┘  │
│                              │                                    │
│                              ▼                                    │
│  编译生成 (slot 函数接收 props):                                  │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │ slots.default = (props) => [createVNode('div', ..., ...)]  │  │
│  └────────────────────────────────────────────────────────────┘  │
│                                                                  │
│  数据流向:                                                        │
│  ┌─────────┐    props    ┌─────────┐    VNode    ┌─────────┐   │
│  │ 子组件   │───────────▶│ 插槽函数 │───────────▶│ 父组件内容│   │
│  │         │  {item,    │         │  返回       │         │   │
│  │         │   index}   │         │  VNode[]    │         │   │
│  └─────────┘             └─────────┘             └─────────┘   │
│                                                                  │
└──────────────────────────────────────────────────────────────────┘
```

### 1.4 动态插槽 (v-if/v-for on slot)

```
┌─────────────────────────────────────────────────────────────────┐
│                    动态插槽编译结果                              │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  模板:                                                           │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │ <Comp>                                                     │  │
│  │   <template v-if="show" #header>Header</template>          │  │
│  │   <template v-for="i in 3" #[`item${i}`]>Item {{ i }}</template> │
│  │ </Comp>                                                    │  │
│  └───────────────────────────────────────────────────────────┘  │
│                              │                                   │
│                              ▼                                   │
│  编译生成 createSlots():                                         │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │ createSlots(                                              │  │
│  │   { default: () => [...] },   // 静态插槽                  │  │
│  │   [                                                    │  │
│  │     { name: 'header', fn: ..., key: '0' },  // v-if     │  │
│  │     { name: 'item1', fn: ... },                    // v-for│  │
│  │     { name: 'item2', fn: ... },                    // v-for│  │
│  │     { name: 'item3', fn: ... }                    // v-for│  │
│  │   ]                                                     │  │
│  │ )                                                       │  │
│  └───────────────────────────────────────────────────────────┘  │
│                              │                                   │
│                              ▼                                   │
│  运行时 createSlots() 处理:                                       │
│  ┌───────────────────────────────────────────────────────────┐  │
│  │ for (dynamicSlot of dynamicSlots) {                       │  │
│  │   if (isArray(slot)) {        // v-for 生成数组            │  │
│  │     for (s of slot) slots[s.name] = s.fn                  │  │
│  │   } else if (slot.key) {     // v-if 有分支 key           │  │
│  │     slots[slot.name] = (...args) => {                     │  │
│  │       const res = slot.fn(...args)                        │  │
│  │       res.key = slot.key   // 标记条件分支                 │  │
│  │       return res                                            │  │
│  │     }                                                      │  │
│  │   } else {                         // 普通动态插槽          │  │
│  │     slots[slot.name] = slot.fn                             │  │
│  │   }                                                        │  │
│  │ }                                                          │  │
│  └───────────────────────────────────────────────────────────┘  │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## 二、完整示例

### 2.1 默认插槽 + Fallback 内容

```vue
<!-- 子组件 MyList.vue -->
<template>
  <ul>
    <slot>  <!-- 没有提供内容时显示 fallback -->
      <li>默认内容: 无数据</li>
    </slot>
  </ul>
</template>

<!-- 父组件使用 -->
<template>
  <MyList />  <!-- 渲染: <li>默认内容: 无数据</li> -->
  <MyList>
    <li>自定义内容</li>  <!-- 渲染: <li>自定义内容</li> -->
  </MyList>
</template>
```

### 2.2 具名插槽

```vue
<!-- 子组件 Layout.vue -->
<template>
  <header>
    <slot name="header" />
  </header>
  <main>
    <slot />  <!-- 默认插槽 -->
  </main>
  <footer>
    <slot name="footer" />
  </footer>
</template>

<!-- 父组件使用 -->
<template>
  <Layout>
    <template #header>
      <h1>标题</h1>
    </template>
    <template #default>
      <p>主要内容</p>
    </template>
    <template #footer>
      <p>页脚</p>
    </template>
  </Layout>
</template>
```

### 2.3 作用域插槽

```vue
<!-- 子组件 Table.vue -->
<template>
  <tr v-for="row in data" :key="row.id">
    <slot name="row" :item="row" :index="row.id" />
  </tr>
</template>
<script setup>
defineProps(['data'])
</script>

<!-- 父组件使用 -->
<template>
  <Table :data="items">
    <template #row="{ item, index }">
      <td>{{ index }}</td>
      <td>{{ item.name }}</td>
    </template>
  </Table>
</template>
```

### 2.4 动态插槽名

```vue
<!-- 父组件 -->
<template>
  <Comp>
    <template #[slotName]>动态内容</template>
  </Comp>
</template>
<script setup>
const slotName = ref('header')
</script>
```

---

## 三、关键源码解析

### 3.1 插槽类型定义

**文件**: `/vue3-source/packages/runtime-core/src/componentSlots.ts`

```typescript
// 第 30-36 行: Slot 类型定义
export type Slot<T extends any = any> = (
  ...args: IfAny<T, any[], [T] | (T extends undefined ? [] : never)>
) => VNode[]

export type InternalSlots = {
  [name: string]: Slot | undefined
}

export type Slots = Readonly<InternalSlots>
```

**解读**:
- `Slot<T>` 是一个函数类型，接收 `T` 类型的参数，返回 `VNode[]`
- 作用域插槽通过泛型 `T` 传递 slot props
- `InternalSlots` 是内部插槽对象格式

### 3.2 SlotFlags 枚举

**文件**: `/vue3-source/packages/shared/src/slotFlags.ts`

```typescript
// 第 1-21 行: SlotFlags 定义
export enum SlotFlags {
  /**
   * Stable slots: 只引用 slot props 或 context state。
   * 插槽能完全捕获自身依赖，父组件不需要强制更新子组件。
   */
  STABLE = 1,

  /**
   * Dynamic slots: 引用了作用域变量 (v-for 或外部 slot prop)，
   * 或包含条件结构 (v-if, v-for)。父组件需要强制更新子组件。
   */
  DYNAMIC = 2,

  /**
   * Forwarded slots: `<slot/>` 被转发到子组件。
   * 是否需要更新取决于父组件自身收到的插槽类型。
   */
  FORWARDED = 3,
}
```

**解读**:
- `STABLE`: 编译时确定，无动态内容，更新优化
- `DYNAMIC`: 包含 v-if/v-for 或作用域变量，每次需要检查更新
- `FORWARDED`: 插槽被透传，需要运行时判断

### 3.3 插槽标准化初始化

**文件**: `/vue3-source/packages/runtime-core/src/componentSlots.ts`

```typescript
// 第 185-205 行: initSlots - 初始化插槽
export const initSlots = (
  instance: ComponentInternalInstance,
  children: VNodeNormalizedChildren,
  optimized: boolean,
): void => {
  const slots = (instance.slots = createInternalObject())
  if (instance.vnode.shapeFlag & ShapeFlags.SLOTS_CHILDREN) {
    const type = (children as RawSlots)._
    if (type) {
      // 编译器标记的插槽 - 跳过标准化
      assignSlots(slots, children as Slots, optimized)
      if (optimized) {
        def(slots, '_', type, true)  // 标记为不可枚举
      }
    } else {
      // 运行时传递的插槽 - 需要标准化
      normalizeObjectSlots(children as RawSlots, slots, instance)
    }
  } else if (children) {
    // 非插槽对象的 children (直接值)
    normalizeVNodeSlots(instance, children)
  }
}
```

**解读**:
- `ShapeFlags.SLOTS_CHILDREN` 标记表示 VNode 有插槽 children
- `children._` 是编译器生成的标记 (`SlotFlags`)
- 有编译器标记时跳过标准化（编译时已处理）
- 无标记时需要运行时标准化

### 3.4 插槽标准化核心函数

**文件**: `/vue3-source/packages/runtime-core/src/componentSlots.ts`

```typescript
// 第 92-119 行: normalizeSlot - 标准化单个插槽
const normalizeSlot = (
  key: string,
  rawSlot: Function,
  ctx: ComponentInternalInstance | null | undefined,
): Slot => {
  // 已有标准化标记则跳过
  if ((rawSlot as any)._n) {
    return rawSlot as Slot
  }
  // 创建标准化插槽函数
  const normalized = withCtx((...args: any[]) => {
    if (
      __DEV__ &&
      currentInstance &&
      !(ctx === null && currentRenderingInstance) &&
      !(ctx && ctx.root !== currentInstance.root)
    ) {
      warn(
        `Slot "${key}" invoked outside of the render function: ` +
        `this will not track dependencies used in the slot.`
      )
    }
    return normalizeSlotValue(rawSlot(...args))
  }, ctx) as Slot
  // 标记为非编译插槽
  ;(normalized as ContextualRenderFn)._c = false
  return normalized
}

// 第 87-90 行: normalizeSlotValue - 标准化插槽值
const normalizeSlotValue = (value: unknown): VNode[] =>
  isArray(value)
    ? value.map(normalizeVNode)
    : [normalizeVNode(value as VNodeChild)]
```

**解读**:
- `withCtx` 包装插槽函数，绑定执行上下文
- `normalizeSlotValue` 确保返回 VNode 数组
- `._c = false` 标记为非编译生成的插槽

### 3.5 插槽更新逻辑

**文件**: `/vue3-source/packages/runtime-core/src/componentSlots.ts`

```typescript
// 第 207-252 行: updateSlots - 更新插槽
export const updateSlots = (
  instance: ComponentInternalInstance,
  children: VNodeNormalizedChildren,
  optimized: boolean,
): void => {
  const { vnode, slots } = instance
  let needDeletionCheck = true
  let deletionComparisonTarget = EMPTY_OBJ

  if (vnode.shapeFlag & ShapeFlags.SLOTS_CHILDREN) {
    const type = (children as RawSlots)._
    if (type) {
      if (__DEV__ && isHmrUpdating) {
        // HMR 更新 - 强制更新
        assignSlots(slots, children as Slots, optimized)
        trigger(instance, TriggerOpTypes.SET, '$slots')
      } else if (optimized && type === SlotFlags.STABLE) {
        // 编译 + 稳定 - 跳过更新和删除检查
        needDeletionCheck = false
      } else {
        // 编译但动态 - 更新但跳过标准化
        assignSlots(slots, children as Slots, optimized)
      }
    } else {
      needDeletionCheck = !(children as RawSlots).$stable
      normalizeObjectSlots(children as RawSlots, slots, instance)
    }
    deletionComparisonTarget = children as RawSlots
  } else if (children) {
    normalizeVNodeSlots(instance, children)
    deletionComparisonTarget = { default: 1 }
  }

  // 删除陈旧插槽
  if (needDeletionCheck) {
    for (const key in slots) {
      if (!isInternalKey(key) && deletionComparisonTarget[key] == null) {
        delete slots[key]
      }
    }
  }
}
```

**解读**:
- `STABLE` 插槽不触发更新（优化点）
- `DYNAMIC` 插槽每次都需要更新
- 删除检查：移除新 children 中不存在的旧插槽

### 3.6 renderSlot 渲染插槽出口

**文件**: `/vue3-source/packages/runtime-core/src/helpers/renderSlot.ts`

```typescript
// 第 25-101 行: renderSlot - 渲染插槽出口
export function renderSlot(
  slots: Slots,
  name: string,
  props: Data = {},
  fallback?: () => VNodeArrayChildren,
  noSlotted?: boolean,
): VNode {
  // Custom Element 模式处理...
  // 省略 CE 相关代码

  let slot = slots[name]

  // 调试警告：SSR 优化插槽检测
  if (__DEV__ && slot && slot.length > 1) {
    warn(`SSR-optimized slot function detected...`)
    slot = () => []
  }

  // 编译插槽禁用块跟踪
  if (slot && (slot as ContextualRenderFn)._c) {
    ;(slot as ContextualRenderFn)._d = false
  }

  openBlock()
  const validSlotContent = slot && ensureValidVNode(slot(props))  // 调用插槽函数
  const slotKey = props.key ||
    (validSlotContent && (validSlotContent as any).key)

  // 创建 Fragment 块
  const rendered = createBlock(
    Fragment,
    {
      key: (slotKey && !isSymbol(slotKey) ? slotKey : `_${name}`) +
           (!validSlotContent && fallback ? '_fb' : ''),  // _fb 标记 fallback
    },
    validSlotContent || (fallback ? fallback() : []),  // 内容或 fallback
    validSlotContent && (slots as RawSlots)._ === SlotFlags.STABLE
      ? PatchFlags.STABLE_FRAGMENT
      : PatchFlags.BAIL,  // BAIL 强制完整 diff
  )

  // 处理 scopeId
  if (!noSlotted && rendered.scopeId) {
    rendered.slotScopeIds = [rendered.scopeId + '-s']
  }

  // 恢复插槽状态
  if (slot && (slot as ContextualRenderFn)._c) {
    ;(slot as ContextualRenderFn)._d = true
  }
  return rendered
}

// 第 103-118 行: ensureValidVNode - 验证 VNode 有效性
export function ensureValidVNode(
  vnodes: VNodeArrayChildren,
): VNodeArrayChildren | null {
  return vnodes.some(child => {
    if (!isVNode(child)) return true
    if (child.type === Comment) return false
    if (child.type === Fragment &&
        !ensureValidVNode(child.children as VNodeArrayChildren))
      return false
    return true
  })
    ? vnodes
    : null
}
```

**解读**:
- `slot(props)` 传递作用域数据给插槽函数
- `ensureValidVNode` 过滤无效 VNode（注释、空 Fragment）
- fallback 通过 `_fb` key 后缀区分实际内容
- `._d` 标记控制是否为编译生成插槽的块跟踪状态

### 3.7 动态插槽创建

**文件**: `/vue3-source/packages/runtime-core/src/helpers/createSlots.ts`

```typescript
// 第 17-46 行: createSlots - 创建动态插槽
export function createSlots(
  slots: Record<string, SSRSlot>,
  dynamicSlots: (
    | CompiledSlotDescriptor
    | CompiledSlotDescriptor[]
    | undefined
  )[],
): Record<string, SSRSlot> {
  for (let i = 0; i < dynamicSlots.length; i++) {
    const slot = dynamicSlots[i]
    // v-for 生成的数组插槽
    if (isArray(slot)) {
      for (let j = 0; j < slot.length; j++) {
        slots[slot[j].name] = slot[j].fn
      }
    } else if (slot) {
      // v-if 条件插槽
      slots[slot.name] = slot.key
        ? (...args: any[]) => {
            const res = slot.fn(...args)
            // 附加分支 key 用于 Fragment 区分
            if (res) (res as any).key = slot.key
            return res
          }
        : slot.fn
    }
  }
  return slots
}
```

### 3.8 插槽编译 - buildSlots

**文件**: `/vue3-source/packages/compiler-core/src/transforms/vSlot.ts`

```typescript
// 第 118-380 行: buildSlots - 编译时构建插槽
export function buildSlots(
  node: ElementNode,
  context: TransformContext,
  buildSlotFn: SlotFnBuilder = buildClientSlotFn,
): { slots: SlotsExpression; hasDynamicSlots: boolean } {
  context.helper(WITH_CTX)

  const { children, loc } = node
  const slotsProperties: Property[] = []
  const dynamicSlots: (ConditionalExpression | CallExpression)[] = []

  // 判断是否有动态插槽
  let hasDynamicSlots = context.scopes.vSlot > 0 || context.scopes.vFor > 0

  // 检查 slot 表达式是否引用作用域变量
  if (!__BROWSER__ && !context.ssr && context.prefixIdentifiers) {
    hasDynamicSlots =
      node.props.some(prop =>
        isVSlot(prop) &&
        (hasScopeRef(prop.arg, context.identifiers) ||
          hasScopeRef(prop.exp, context.identifiers))
      ) || children.some(child => hasScopeRef(child, context.identifiers))
  }

  // 1. 处理组件上的 v-slot
  const onComponentSlot = findDir(node, 'slot', true)
  if (onComponentSlot) {
    slotsProperties.push(
      createObjectProperty(
        arg || createSimpleExpression('default', true),
        buildSlotFn(exp, undefined, children, loc),
      ),
    )
  }

  // 2. 处理子元素中的 <template v-slot>
  for (let i = 0; i < children.length; i++) {
    const slotElement = children[i]
    let slotDir

    if (!isTemplateNode(slotElement) ||
        !(slotDir = findDir(slotElement, 'slot', true))) {
      // 非模板插槽，收集为隐式默认插槽
      if (slotElement.type !== NodeTypes.COMMENT) {
        implicitDefaultChildren.push(slotElement)
      }
      continue
    }

    // ... 处理具名插槽、v-if、v-for

    // v-if 处理
    if ((vIf = findDir(slotElement, 'if'))) {
      hasDynamicSlots = true
      dynamicSlots.push(
        createConditionalExpression(
          vIf.exp!,
          buildDynamicSlot(slotName, slotFunction, conditionalBranchIndex++),
          defaultFallback,
        ),
      )
    }
    // v-for 处理
    else if (vFor) {
      hasDynamicSlots = true
      dynamicSlots.push(
        createCallExpression(context.helper(RENDER_LIST), [
          parseResult.source,
          createFunctionExpression(
            createForLoopParams(parseResult),
            buildDynamicSlot(slotName, slotFunction),
          ),
        ]),
      )
    }
  }

  // 3. 确定 SlotFlags
  const slotFlag = hasDynamicSlots
    ? SlotFlags.DYNAMIC
    : hasForwardedSlots(node.children)
      ? SlotFlags.FORWARDED
      : SlotFlags.STABLE

  // 4. 生成 slots 对象
  let slots = createObjectExpression(
    slotsProperties.concat(
      createObjectProperty(`_`, createSimpleExpression(slotFlag + '', false))
    )
  )

  // 5. 动态插槽包装
  if (dynamicSlots.length) {
    slots = createCallExpression(context.helper(CREATE_SLOTS), [
      slots,
      createArrayExpression(dynamicSlots),
    ])
  }

  return { slots, hasDynamicSlots }
}
```

### 3.9 插槽出口编译 - transformSlotOutlet

**文件**: `/vue3-source/packages/compiler-core/src/transforms/transformSlotOutlet.ts`

```typescript
// 第 18-53 行: transformSlotOutlet - 编译 <slot/> 出口
export const transformSlotOutlet: NodeTransform = (node, context) => {
  if (isSlotOutlet(node)) {
    const { children, loc } = node
    const { slotName, slotProps } = processSlotOutlet(node, context)

    const slotArgs: CallExpression['arguments'] = [
      context.prefixIdentifiers ? `_ctx.$slots` : `$slots`,  // slots 对象
      slotName,                         // 插槽名
      '{}',                            // props
      'undefined',                     // fallback
      'true',                          // noSlotted
    ]
    let expectedLen = 2

    if (slotProps) {
      slotArgs[2] = slotProps
      expectedLen = 3
    }

    if (children.length) {
      slotArgs[3] = createFunctionExpression([], children, false, false, loc)
      expectedLen = 4
    }

    slotArgs.splice(expectedLen)

    node.codegenNode = createCallExpression(
      context.helper(RENDER_SLOT),
      slotArgs,
      loc,
    )
  }
}
```

---

## 四、概念快速参考

### 4.1 插槽相关符号

| 符号 | 位置 | 含义 |
|------|------|------|
| `._n` | `normalizeSlot` | 标准化标记，已标准化的插槽 |
| `._c` | `ContextualRenderFn` | 编译生成插槽标记 |
| `._d` | `ContextualRenderFn` | 禁用块跟踪标记 |
| `._ctx` | `RawSlots` | 插槽拥有者组件实例 |
| `._` | `Slots` | `SlotFlags` 编译器标记 |
| `$stable` | `RawSlots` | 稳定插槽标记 |

### 4.2 关键函数对照表

| 函数 | 文件 | 作用 |
|------|------|------|
| `initSlots` | componentSlots.ts | 初始化组件插槽 |
| `updateSlots` | componentSlots.ts | 更新组件插槽 |
| `normalizeSlot` | componentSlots.ts | 标准化单个插槽函数 |
| `normalizeObjectSlots` | componentSlots.ts | 标准化插槽对象 |
| `renderSlot` | renderSlot.ts | 渲染插槽出口 |
| `createSlots` | createSlots.ts | 创建动态插槽 |
| `buildSlots` | vSlot.ts (编译器) | 编译时构建插槽 |
| `transformSlotOutlet` | transformSlotOutlet.ts | 编译 `<slot/>` |

### 4.3 PatchFlags 与插槽

| Flag | 值 | 用于插槽 |
|------|-----|---------|
| `STABLE_FRAGMENT` | `8` | 稳定插槽 Fragment |
| `BAIL` | `-1` | 动态插槽，完整 diff |

---

## 五、面试问题

### Q1: Vue3 中 `$slots` 和 `$scopedSlots` 有什么区别？

**答案**:
Vue3 已经统一了 `$slots` 和 `$scopedSlots`。在 Vue2 中，`$slots` 包含普通插槽，`$scopedSlots` 包含作用域插槽。Vue3 中所有插槽都通过 `$slots` 访问，作用域插槽传递的 props 通过插槽函数参数获取。

```javascript
// Vue2
this.$slots.default    // 普通插槽
this.$scopedSlots.item // 作用域插槽

// Vue3
this.$slots.default(props => ...)  // 统一在 $slots 中
```

---

### Q2: 插槽的 fallback（后备内容）是如何实现的？

**答案**:
Fallback 内容通过编译时作为 `<slot>` 的 children 收集，运行时传递给 `renderSlot` 的 `fallback` 参数。

```typescript
// 编译 <slot>fallback</slot> 生成:
renderSlot(slots, "default", {}, () => [VNode("fallback")])
```

当 `slot(props)` 返回无效内容时，使用 `fallback()` 的返回值作为渲染内容。

---

### Q3: 什么是动态插槽？如何实现？

**答案**:
动态插槽指插槽名在运行时确定，或插槽内容受 v-if/v-for 影响。

**动态插槽名**:
```vue
<template #[slotName]>content</template>
```
编译为 `createSlots(..., [{ name: slotName, fn: ... }])`

**v-if on slot**:
```vue
<template v-if="show" #header>Header</template>
```
编译为条件表达式，添加到 `dynamicSlots` 数组

---

### Q4: Vue3 插槽的更新优化机制是什么？

**答案**:
Vue3 通过 `SlotFlags` 优化插槽更新：

1. **STABLE (1)**: 插槽内容稳定，不引用响应式变量，跳过更新检查
2. **DYNAMIC (2)**: 包含 v-if/v-for 或作用域变量，每次强制更新
3. **FORWARDED (3)**: 插槽被透传，运行时检查父组件插槽类型

```typescript
// updateSlots 中的优化
if (optimized && type === SlotFlags.STABLE) {
  needDeletionCheck = false  // 跳过更新和删除检查
}
```

---

### Q5: 解释插槽渲染时 `_d` 标记的作用？

**答案**:
`_d` 标记控制编译生成插槽函数的块跟踪状态。

```typescript
// renderSlot 中:
if (slot && (slot as ContextualRenderFn)._c) {
  ;(slot as ContextualRenderFn)._d = false  // 临时禁用
}
openBlock()
// ... 执行 slot(props)
;(slot as ContextualRenderFn)._d = true   // 恢复
```

- `._c = true`: 编译生成的插槽函数
- `._d = false`: 临时禁用块跟踪（renderSlot 内部调用）
- `._d = true`: 恢复块跟踪

这是为了避免手动调用编译生成的插槽函数时，干扰模板的块跟踪优化。

---

## 六、相关源文件索引

| 文件路径 | 内容 |
|---------|------|
| `packages/runtime-core/src/componentSlots.ts` | 插槽运行时核心实现 |
| `packages/runtime-core/src/helpers/renderSlot.ts` | `renderSlot` 渲染函数 |
| `packages/runtime-core/src/helpers/createSlots.ts` | 动态插槽创建 |
| `packages/shared/src/slotFlags.ts` | `SlotFlags` 枚举定义 |
| `packages/compiler-core/src/transforms/vSlot.ts` | `v-slot` 指令编译 |
| `packages/compiler-core/src/transforms/transformSlotOutlet.ts` | `<slot>` 出口编译 |
| `packages/shared/src/shapeFlags.ts` | `SLOTS_CHILDREN` 标记 |
