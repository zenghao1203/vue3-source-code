# Vue3 副作用系统：effect、watch、watchEffect 深度解析

## 概述

Vue3 的副作用系统是响应式框架的核心组成部分，负责追踪响应式依赖变化并在变化时触发相应的回调函数。该系统由三个主要概念构成：

- **Effect**：最小的副作用执行单元
- **watch**：监听特定数据源的变化
- **watchEffect**：自动追踪依赖的副作用

---

## 一、Effect 与 ReactiveEffect 关系

### 1.1 核心类型定义

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/reactivity/src/effect.ts`

```typescript
// 第 87-228 行：ReactiveEffect 类定义
export class ReactiveEffect<T = any>
  implements Subscriber, ReactiveEffectOptions
{
  deps?: Link = undefined           // 双向链表：所有依赖
  depsTail?: Link = undefined        // 链表尾指针
  flags: EffectFlags                 // 状态标志位
  next?: Subscriber = undefined      // 批处理链表指针
  cleanup?: () => void = undefined   // 清理函数

  scheduler?: EffectScheduler         // 调度器
  fn: () => T                        // 副作用函数

  constructor(public fn: () => T) { /* ... */ }

  run(): T { /* 执行副作用 */ }
  stop(): void { /* 停止追踪 */ }
  trigger(): void { /* 触发执行 */ }
}
```

### 1.2 EffectFlags 状态标志

```typescript
// 第 41-53 行
export enum EffectFlags {
  ACTIVE = 1 << 0,       // 活跃状态
  RUNNING = 1 << 1,       // 正在执行中
  TRACKING = 1 << 2,      // 正在追踪依赖
  NOTIFIED = 1 << 3,     // 已通知待执行
  DIRTY = 1 << 4,         // 脏标记（需要重新执行）
  ALLOW_RECURSE = 1 << 5, // 允许递归
  PAUSED = 1 << 6,        // 暂停状态
  EVALUATED = 1 << 7,     // 已评估
}
```

### 1.3 Effect 执行流程图

```
┌─────────────────────────────────────────────────────────────┐
│                    ReactiveEffect                          │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│   ┌──────────┐    run()    ┌─────────────────────────────┐  │
│   │  ACTIVE  │ ─────────► │ 1. flags |= RUNNING         │  │
│   └──────────┘            │ 2. cleanupEffect()          │  │
│                           │ 3. prepareDeps()             │  │
│                           │ 4. 执行 fn()                  │  │
│                           │ 5. cleanupDeps()              │  │
│                           │ 6. flags &= ~RUNNING          │  │
│                           └─────────────────────────────┘  │
│                                     │                       │
│                                     ▼                       │
│                           ┌─────────────────────┐           │
│                           │   依赖追踪           │           │
│                           │   (track 阶段)      │           │
│                           └─────────────────────┘           │
│                                     │                       │
│                                     ▼                       │
│                           ┌─────────────────────┐           │
│                           │   变化触发           │           │
│                           │   (trigger 阶段)    │           │
│                           └─────────────────────┘           │
└─────────────────────────────────────────────────────────────┘
```

### 1.4 Link 双向链表结构

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/reactivity/src/dep.ts`

```typescript
// 第 32-62 行
export class Link {
  version: number              // 依赖版本号

  // 属于 Subscriber 的依赖链表
  nextDep?: Link
  prevDep?: Link

  // 属于 Dep 的订阅者链表
  nextSub?: Link
  prevSub?: Link

  prevActiveLink?: Link        // 保存之前的 activeLink
}
```

```
Subscriber (ReactiveEffect)
    │
    ├── deps (Link链表)
    │     │
    │     ├── Link ──► Dep (ref.count)
    │     │
    │     ├── Link ──► Dep (reactive.obj.x)
    │     │
    │     └── Link ──► Dep (computed.value)
    │
    └── depsTail ◄────────────────────┐
                                      │
              Link <──────── Link <──────── Link
              prevDep                 prevDep      prevDep
```

---

## 二、effect() - 创建响应式副作用

### 2.1 源码分析

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/reactivity/src/effect.ts`

```typescript
// 第 484-505 行
export function effect<T = any>(
  fn: () => T,
  options?: ReactiveEffectOptions,
): ReactiveEffectRunner<T> {
  // 如果传入的是已存在的 runner，提取其 fn
  if ((fn as ReactiveEffectRunner).effect instanceof ReactiveEffect) {
    fn = (fn as ReactiveEffectRunner).effect.fn
  }

  // 创建 ReactiveEffect 实例
  const e = new ReactiveEffect(fn)

  // 合并选项（scheduler, onStop, onTrack, onTrigger）
  if (options) {
    extend(e, options)
  }

  // 立即执行一次（建立依赖追踪）
  try {
    e.run()
  } catch (err) {
    e.stop()
    throw err
  }

  // 创建 runner 函数
  const runner = e.run.bind(e) as ReactiveEffectRunner
  runner.effect = e
  return runner
}
```

### 2.2 ReactiveEffect.run() 详解

```typescript
// 第 162-192 行
run(): T {
  if (!(this.flags & EffectFlags.ACTIVE)) {
    // 已停止，直接执行（不追踪）
    return this.fn()
  }

  this.flags |= EffectFlags.RUNNING      // 标记为运行中
  cleanupEffect(this)                     // 执行上一次的清理
  prepareDeps(this)                       // 准备依赖追踪

  const prevEffect = activeSub            // 保存之前的活跃 effect
  const prevShouldTrack = shouldTrack
  activeSub = this                        // 设置当前活跃 effect
  shouldTrack = true

  try {
    return this.fn()                     // 执行副作用函数
  } finally {
    // 恢复之前的状态
    cleanupDeps(this)                     // 清理未使用的依赖
    activeSub = prevEffect
    shouldTrack = prevShouldTrack
    this.flags &= ~EffectFlags.RUNNING
  }
}
```

### 2.3 依赖追踪机制

```typescript
// 第 312-322 行：prepareDeps - 准备依赖追踪
function prepareDeps(sub: Subscriber) {
  for (let link = sub.deps; link; link = link.nextDep) {
    link.version = -1                    // 重置版本为 -1
    link.prevActiveLink = link.dep.activeLink
    link.dep.activeLink = link           // 建立链接
  }
}

// 第 324-351 行：cleanupDeps - 清理未使用的依赖
function cleanupDeps(sub: Subscriber) {
  let head
  let tail = sub.depsTail
  let link = tail

  while (link) {
    const prev = link.prevDep
    if (link.version === -1) {
      // version 仍为 -1 表示本次未使用，移除
      removeSub(link)                     // 从 dep 的订阅者链表移除
      removeDep(link)                     // 从 effect 的依赖链表移除
    } else {
      head = link                         // 更新链表头
    }
    link.dep.activeLink = link.prevActiveLink  // 恢复之前的 activeLink
    link = prev
  }
  sub.deps = head
  sub.depsTail = tail
}
```

### 2.4 使用示例

```typescript
import { effect, reactive, ref } from 'vue'

// 示例 1：基本 effect
const count = ref(0)
const runner = effect(() => {
  console.log('count changed:', count.value)
})
count.value++  // 输出: "count changed: 1"

// 示例 2：带 scheduler
const obj = reactive({ x: 1 })
effect(
  () => console.log('x =', obj.x),
  {
    scheduler: () => {
      console.log('triggered!')
    }
  }
)
obj.x = 2  // 先输出 "triggered!"，然后在微任务中输出 "x = 2"

// 示例 3：手动停止
runner.stop()  // 停止追踪
```

### 2.5 追踪控制函数

```typescript
// 第 525-544 行
export function pauseTracking(): void {
  trackStack.push(shouldTrack)
  shouldTrack = false
}

export function enableTracking(): void {
  trackStack.push(shouldTrack)
  shouldTrack = true
}

export function resetTracking(): void {
  const last = trackStack.pop()
  shouldTrack = last === undefined ? true : last
}
```

---

## 三、watch() - 监听特定数据源

### 3.1 watch 架构分层

```
┌──────────────────────────────────────────────────────────────┐
│                    runtime-core/src/apiWatch.ts              │
│                          (高层封装)                           │
│  - watch() / watchEffect() / watchSyncEffect() / watchPostEffect() │
│  - 处理 flush 调度、SSR、组件实例关联                        │
└────────────────────────────┬─────────────────────────────────┘
                             │ 调用
                             ▼
┌──────────────────────────────────────────────────────────────┐
│                    reactivity/src/watch.ts                   │
│                        (核心实现)                             │
│  - source 类型处理（ref/reactive/getter/array）             │
│  - 回调函数封装、依赖追踪、cleanup 注册                      │
└──────────────────────────────────────────────────────────────┘
```

### 3.2 runtime-core 层：doWatch

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/apiWatch.ts`

```typescript
// 第 146-242 行
function doWatch(
  source: WatchSource | WatchSource[] | WatchEffect | object,
  cb: WatchCallback | null,
  options: WatchOptions = EMPTY_OBJ,
): WatchHandle {
  const { immediate, deep, flush, once } = options

  // 第 194-196 行：绑定错误处理到当前组件实例
  const instance = currentInstance
  baseWatchOptions.call = (fn, type, args) =>
    callWithAsyncErrorHandling(fn, instance, type, args)

  // 第 198-229 行：配置调度器
  let isPre = false
  if (flush === 'post') {
    // post 调度器：放入 post 渲染队列
    baseWatchOptions.scheduler = job => {
      queuePostRenderEffect(job, instance && instance.suspense)
    }
  } else if (flush !== 'sync') {
    // 默认 pre 调度器
    isPre = true
    baseWatchOptions.scheduler = (job, isFirstRun) => {
      if (isFirstRun) {
        job()                            // 首次立即执行
      } else {
        queueJob(job)                    // 后续放入队列
      }
    }
  }

  // 第 216-229 行：增强 job 配置
  baseWatchOptions.augmentJob = (job: SchedulerJob) => {
    if (cb) {
      job.flags! |= SchedulerJobFlags.ALLOW_RECURSE  // 允许递归触发
    }
    if (isPre) {
      job.flags! |= SchedulerJobFlags.PRE
      if (instance) {
        job.id = instance.uid              // 设置组件 ID 用于排序
        ;(job as SchedulerJob).i = instance
      }
    }
  }

  // 调用底层 watch 实现
  return baseWatch(source, cb, baseWatchOptions)
}
```

### 3.3 reactivity 层：watch 核心实现

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/reactivity/src/watch.ts`

```typescript
// 第 120-331 行
export function watch(
  source: WatchSource | WatchSource[] | WatchEffect | object,
  cb?: WatchCallback | null,
  options: WatchOptions = EMPTY_OBJ,
): WatchHandle {
  const { immediate, deep, once, scheduler, augmentJob, call } = options

  let effect: ReactiveEffect
  let getter: () => any
  let cleanup: (() => void) | undefined
  let boundCleanup: typeof onWatcherCleanup
  let forceTrigger = false
  let isMultiSource = false

  // 第 153-205 行：source 类型处理
  if (isRef(source)) {
    getter = () => source.value
    forceTrigger = isShallow(source)
  } else if (isReactive(source)) {
    getter = () => reactiveGetter(source)
    forceTrigger = true
  } else if (isArray(source)) {
    isMultiSource = true
    getter = () =>
      source.map(s => {
        if (isRef(s)) return s.value
        else if (isReactive(s)) return reactiveGetter(s)
        else if (isFunction(s)) return call ? call(s, WATCH_GETTER) : s()
      })
  } else if (isFunction(source)) {
    if (cb) {
      // 带回调的 getter
      getter = call
        ? () => call(source, WatchErrorCodes.WATCH_GETTER)
        : (source as () => any)
    } else {
      // watchEffect 的情况
      getter = () => {
        if (cleanup) {
          pauseTracking()
          try { cleanup() }
          finally { resetTracking() }
        }
        const currentEffect = activeWatcher
        activeWatcher = effect
        try {
          return call
            ? call(source, WatchErrorCodes.WATCH_CALLBACK, [boundCleanup])
            : source(boundCleanup)
        } finally {
          activeWatcher = currentEffect
        }
      }
    }
  }

  // 第 207-211 行：deep 模式下包装 getter
  if (cb && deep) {
    const baseGetter = getter
    getter = () => traverse(baseGetter(), deep === true ? Infinity : deep)
  }

  // 第 234-282 行：job 函数定义
  const job = (immediateFirstRun?: boolean) => {
    if (
      !(effect.flags & EffectFlags.ACTIVE) ||
      (!effect.dirty && !immediateFirstRun)
    ) {
      return
    }

    if (cb) {
      // watch(source, cb) 模式
      const newValue = effect.run()
      if (
        immediateFirstRun ||
        deep ||
        forceTrigger ||
        (isMultiSource
          ? (newValue as any[]).some((v, i) => hasChanged(v, oldValue[i]))
          : hasChanged(newValue, oldValue))
      ) {
        // 执行清理
        if (cleanup) cleanup()

        // 设置当前 watcher
        const currentWatcher = activeWatcher
        activeWatcher = effect
        try {
          const args = [
            newValue,
            oldValue === INITIAL_WATCHER_VALUE ? undefined : oldValue,
            boundCleanup,
          ]
          oldValue = newValue
          call
            ? call(cb!, WatchErrorCodes.WATCH_CALLBACK, args)
            : cb!(...args)
        } finally {
          activeWatcher = currentWatcher
        }
      }
    } else {
      // watchEffect 模式
      effect.run()
    }
  }

  // 第 288-293 行：创建 ReactiveEffect
  effect = new ReactiveEffect(getter)
  effect.scheduler = scheduler
    ? () => scheduler(job, false)
    : (job as EffectScheduler)

  // 第 294 行：绑定 cleanup 函数
  boundCleanup = fn => onWatcherCleanup(fn, false, effect)

  // 第 296-306 行：设置 onStop 清理
  effect.onStop = () => {
    const cleanups = cleanupMap.get(effect)
    if (cleanups) {
      if (call) {
        call(cleanups, WatchErrorCodes.WATCH_CLEANUP)
      } else {
        for (const cleanup of cleanups) cleanup()
      }
      cleanupMap.delete(effect)
    }
  }

  // 第 313-324 行：初始化执行
  if (cb) {
    if (immediate) {
      job(true)                           // immediate 立即执行
    } else {
      oldValue = effect.run()             // 记录初始值
    }
  } else if (scheduler) {
    scheduler(job.bind(null, true), true)
  } else {
    effect.run()
  }

  // 第 326-328 行：返回 handle
  watchHandle.pause = effect.pause.bind(effect)
  watchHandle.resume = effect.resume.bind(effect)
  watchHandle.stop = watchHandle

  return watchHandle
}
```

### 3.4 watch 使用示例

```typescript
import { ref, reactive, watch } from 'vue'

// 示例 1：监听 ref
const count = ref(0)
watch(count, (newVal, oldVal) => {
  console.log(`count changed: ${oldVal} -> ${newVal}`)
})
count.value++  // oldVal=0, newVal=1

// 示例 2：监听 reactive 对象
const state = reactive({ x: 1, y: 2 })
watch(
  () => state.x,
  (newVal, oldVal) => console.log(`x: ${oldVal} -> ${newVal}`)
)
state.x = 10  // 触发

// 示例 3：监听多个源
watch(
  [ref1, ref2, () => state.x],
  ([v1, v2, v3], [o1, o2, o3]) => {
    console.log('changed!')
  }
)

// 示例 4：immediate 选项
watch(count, (newVal, oldVal) => {
  console.log('immediate!')
}, { immediate: true })  // 立即执行一次

// 示例 5：deep 深度监听
watch(
  () => state,
  (newVal, oldVal) => console.log('deep changed!'),
  { deep: true }
)

// 示例 6：once 只执行一次
watch(count, () => {
  console.log('only once!')
}, { once: true })
```

---

## 四、watchEffect() - 隐式依赖追踪

### 4.1 watchEffect 实现

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/apiWatch.ts`

```typescript
// 第 56-61 行
export function watchEffect(
  effect: WatchEffect,
  options?: WatchEffectOptions,
): WatchHandle {
  return doWatch(effect, null, options)
}
```

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/reactivity/src/watch.ts`

```typescript
// 第 174-201 行：getter 处理
} else if (isFunction(source)) {
  if (cb) {
    // 有回调 = 普通 getter
    getter = call
      ? () => call(source, WatchErrorCodes.WATCH_GETTER)
      : (source as () => any)
  } else {
    // 无回调 = watchEffect
    getter = () => {
      if (cleanup) {
        pauseTracking()
        try { cleanup() }
        finally { resetTracking() }
      }
      const currentEffect = activeWatcher
      activeWatcher = effect
      try {
        return call
          ? call(source, WatchErrorCodes.WATCH_CALLBACK, [boundCleanup])
          : source(boundCleanup)
      } finally {
        activeWatcher = currentEffect
      }
    }
  }
}
```

### 4.2 watchEffect vs watch 对比

| 特性 | watchEffect | watch |
|------|-------------|-------|
| 依赖追踪 | 自动（隐式） | 需手动指定 |
| 回调参数 | 无 | 有 (new, old, onCleanup) |
| 首次执行 | 立即（flush !== 'post'） | 需设置 immediate |
| 适用场景 | 副作用逻辑，不需要旧值 | 需要旧值/精确控制 |

### 4.3 watchEffect 示例

```typescript
import { ref, watchEffect } from 'vue'

const count = ref(0)
const name = ref('Tom')

// 自动追踪 count 和 name
watchEffect(() => {
  console.log(`${name.value}: ${count.value}`)
})

count.value++      // 触发
name.value = 'Jerry'  // 触发

// 返回清理函数
const stop = watchEffect((onCleanup) => {
  const timer = setTimeout(() => console.log('tick'), 1000)
  onCleanup(() => clearTimeout(timer))  // 清理
})

stop()  // 停止监听
```

---

## 五、Scheduler 调度机制

### 5.1 flush 三种模式

```typescript
// apiWatch.ts 第 199-214 行
if (flush === 'post') {
  // post 模式：组件渲染后执行
  baseWatchOptions.scheduler = job => {
    queuePostRenderEffect(job, instance && instance.suspense)
  }
} else if (flush !== 'sync') {
  // pre 模式（默认）：组件更新前执行
  isPre = true
  baseWatchOptions.scheduler = (job, isFirstRun) => {
    if (isFirstRun) {
      job()                    // 首次立即执行
    } else {
      queueJob(job)            // 后续排队
    }
  }
}
// sync 模式：无调度，直接执行（默认 scheduler）
```

### 5.2 调度流程图

```
┌─────────────────────────────────────────────────────────────────┐
│                         调度器流程                               │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   数据变化 ──► Dep.notify() ──► Subscriber.notify()             │
│                              │                                  │
│                              ▼                                  │
│                    batch() 加入批处理队列                        │
│                              │                                  │
│                              ▼                                  │
│                    endBatch() 执行批处理                         │
│                              │                                  │
│         ┌────────────────────┼────────────────────┐            │
│         │                    │                    │            │
│         ▼                    ▼                    ▼            │
│   ┌──────────┐        ┌──────────┐        ┌──────────┐        │
│   │   sync   │        │   pre    │        │   post   │        │
│   │ (立即)   │        │ (队列前)  │        │ (队列后)  │        │
│   └──────────┘        └──────────┘        └──────────┘        │
│       │                    │                    │              │
│       ▼                    ▼                    ▼              │
│   scheduler()         queueJob()         queuePostRenderEffect│
│   (同步执行)          (微任务调度)         (post渲染队列)        │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### 5.3 队列优先级

```
┌─────────────────────────────────────────────────────────────┐
│                    flushJobs 执行顺序                         │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│   1. flushPreFlushCbs() - pre 队列（组件更新前）             │
│      └─ 排序：按 job.id（组件 uid）升序                      │
│                                                             │
│   2. 主队列执行（queue）                                     │
│      └─ 排序：pre job 在前，id 小在前                        │
│                                                             │
│   3. flushPostFlushCbs() - post 队列（渲染后）              │
│      └─ 排序：按 job.id 升序                                │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 5.4 队列实现

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/runtime-core/src/scheduler.ts`

```typescript
// 第 99-117 行
export function queueJob(job: SchedulerJob): void {
  if (!(job.flags! & SchedulerJobFlags.QUEUED)) {
    const jobId = getId(job)
    const lastJob = queue[queue.length - 1]

    if (
      !lastJob ||
      (!(job.flags! & SchedulerJobFlags.PRE) && jobId >= getId(lastJob))
    ) {
      // 快速路径：插入队尾
      queue.push(job)
    } else {
      // 二分查找插入位置
      queue.splice(findInsertionIndex(jobId), 0, job)
    }

    job.flags! |= SchedulerJobFlags.QUEUED
    queueFlush()                         // 触发微任务执行
  }
}

// 第 78-97 行：二分查找插入位置
function findInsertionIndex(id: number) {
  let start = flushIndex + 1
  let end = queue.length

  while (start < end) {
    const middle = (start + end) >>> 1
    const middleJob = queue[middle]
    const middleJobId = getId(middleJob)
    if (
      middleJobId < id ||
      (middleJobId === id && middleJob.flags! & SchedulerJobFlags.PRE)
    ) {
      start = middle + 1
    } else {
      end = middle
    }
  }
  return start
}
```

---

## 六、cleanup 清理机制

### 6.1 cleanup 注册与执行

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/reactivity/src/watch.ts`

```typescript
// 第 82-118 行
const cleanupMap: WeakMap<ReactiveEffect, (() => void)[]> = new WeakMap()
let activeWatcher: ReactiveEffect | undefined = undefined

export function onWatcherCleanup(
  cleanupFn: () => void,
  failSilently = false,
  owner: ReactiveEffect | undefined = activeWatcher,
): void {
  if (owner) {
    let cleanups = cleanupMap.get(owner)
    if (!cleanups) cleanupMap.set(owner, (cleanups = []))
    cleanups.push(cleanupFn)
  } else if (__DEV__ && !failSilently) {
    warn(`onWatcherCleanup() was called when there was no active watcher`)
  }
}
```

### 6.2 cleanup 执行时机

```
┌─────────────────────────────────────────────────────────────┐
│                    cleanup 执行时机                           │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│   watch(() => state, (newVal, oldVal, onCleanup) => {      │
│                                                             │
│     const timer = setTimeout(...)                          │
│                                                             │
│     // 注册清理函数：下次回调前 或 watch 停止时执行           │
│     onCleanup(() => clearTimeout(timer))                   │
│   })                                                        │
│                                                             │
│   ┌─────────────────────────────────────────────────────┐   │
│   │  下次触发流程：                                       │   │
│   │                                                     │   │
│   │  1. job() 被调用                                    │   │
│   │  2. if (cleanup) cleanup() 执行清理                 │   │
│   │  3. 执行新的回调                                    │   │
│   │  4. 注册新的 onCleanup                             │   │
│   └─────────────────────────────────────────────────────┘   │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 6.3 effect.onStop 清理

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/reactivity/src/watch.ts`

```typescript
// 第 296-306 行
cleanup = effect.onStop = () => {
  const cleanups = cleanupMap.get(effect)
  if (cleanups) {
    if (call) {
      call(cleanups, WatchErrorCodes.WATCH_CLEANUP)
    } else {
      for (const cleanup of cleanups) cleanup()
    }
    cleanupMap.delete(effect)
  }
}
```

### 6.4 cleanup 示例

```typescript
import { watch, onWatcherCleanup } from 'vue'

watch(count, (newVal, oldVal, onCleanup) => {
  console.log('count changed:', newVal)

  // 注册异步清理
  const controller = new AbortController()
  fetch('/api/data', { signal: controller.signal })
    .then(res => res.json())
    .then(data => console.log(data))
    .catch(() => {})

  // 清理：下次触发或停止时执行
  onCleanup(() => controller.abort())
})

// 停止时自动清理
// watchHandle.stop()
```

---

## 七、批量更新与 flush 机制

### 7.1 批量处理原理

**文件**: `/Users/zenghao/AI-learn-code/vue3-source-code/vue3-source/packages/reactivity/src/effect.ts`

```typescript
// 第 247-260 行
let batchDepth = 0
let batchedSub: Subscriber | undefined
let batchedComputed: Subscriber | undefined

export function batch(sub: Subscriber, isComputed = false): void {
  sub.flags |= EffectFlags.NOTIFIED
  if (isComputed) {
    sub.next = batchedComputed
    batchedComputed = sub
    return
  }
  sub.next = batchedSub
  batchedSub = sub
}

// 第 265-267 行
export function startBatch(): void {
  batchDepth++
}

// 第 273-310 行
export function endBatch(): void {
  if (--batchDepth > 0) {
    return
  }

  // 先处理 computed
  if (batchedComputed) {
    let e: Subscriber | undefined = batchedComputed
    batchedComputed = undefined
    while (e) {
      const next: Subscriber | undefined = e.next
      e.next = undefined
      e.flags &= ~EffectFlags.NOTIFIED
      e = next
    }
  }

  // 再处理普通 subscriber
  let error: unknown
  while (batchedSub) {
    let e: Subscriber | undefined = batchedSub
    batchedSub = undefined
    while (e) {
      const next: Subscriber | undefined = e.next
      e.next = undefined
      e.flags &= ~EffectFlags.NOTIFIED
      if (e.flags & EffectFlags.ACTIVE) {
        try {
          (e as ReactiveEffect).trigger()
        } catch (err) {
          if (!error) error = err
        }
      }
      e = next
    }
  }

  if (error) throw error
}
```

### 7.2 批量更新流程图

```
┌─────────────────────────────────────────────────────────────┐
│                     批量更新流程                              │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│   obj.x = 1                                                 │
│   obj.y = 2                                                 │
│   obj.z = 3      ───►  触发 3 次 set                         │
│                        │                                   │
│                        ▼                                   │
│              ┌─────────────────────┐                        │
│              │   startBatch()      │  batchDepth = 1        │
│              └─────────────────────┘                        │
│                        │                                   │
│                        ▼                                   │
│              ┌─────────────────────┐                        │
│              │   Dep.notify()       │                        │
│              │   batch(subscriber)  │  链接到 batchedSub    │
│              └─────────────────────┘                        │
│                        │                                   │
│                        ▼                                   │
│              ┌─────────────────────┐                        │
│              │   endBatch()         │  batchDepth = 0       │
│              └─────────────────────┘                        │
│                        │                                   │
│                        ▼                                   │
│              ┌─────────────────────┐                        │
│              │  while(batchedSub)   │                        │
│              │  trigger() 执行      │  合并为一次微任务      │
│              └─────────────────────┘                        │
│                                                             │
└─────────────────────────────────────────────────────────────┘
```

### 7.3 ReactiveEffect.notify

```typescript
// 第 150-160 行
notify(): void {
  if (
    this.flags & EffectFlags.RUNNING &&
    !(this.flags & EffectFlags.ALLOW_RECURSE)
  ) {
    return                          // 防止递归
  }
  if (!(this.flags & EffectFlags.NOTIFIED)) {
    batch(this)                     // 加入批处理
  }
}
```

### 7.4 ReactiveEffect.trigger

```typescript
// 第 206-214 行
trigger(): void {
  if (this.flags & EffectFlags.PAUSED) {
    pausedQueueEffects.add(this)    // 暂停则加入待执行队列
  } else if (this.scheduler) {
    this.scheduler()                // 调用调度器
  } else {
    this.runIfDirty()               // 脏检查后执行
  }
}
```

---

## 八、概念速查表

| 概念 | 说明 | 源码位置 |
|------|------|----------|
| `ReactiveEffect` | 响应式副作用核心类 | effect.ts:87 |
| `effect()` | 创建副作用的工厂函数 | effect.ts:484 |
| `watch()` | 监听数据源变化 | watch.ts:120 |
| `watchEffect()` | 隐式追踪副作用 | apiWatch.ts:56 |
| `batch()` | 加入批处理队列 | effect.ts:251 |
| `endBatch()` | 执行批处理 | effect.ts:273 |
| `queueJob()` | 调度 pre 任务 | scheduler.ts:99 |
| `queuePostRenderEffect()` | 调度 post 任务 | renderer.ts:292 |
| `onWatcherCleanup()` | 注册清理函数 | watch.ts:103 |
| `Link` | 依赖订阅链表节点 | dep.ts:32 |

### 调度模式对比

| flush | 执行时机 | 队列 | 使用场景 |
|-------|----------|------|----------|
| `sync` | 同步立即 | 无 | 测试、极低延迟 |
| `pre` | 微任务早期 | queueJob | 默认，组件更新前 |
| `post` | 微任务晚期 | postFlush | DOM 依赖、mounted 后 |

### 状态标志位

```
EffectFlags:
  ACTIVE       - 活跃状态
  RUNNING      - 执行中
  TRACKING     - 追踪中
  NOTIFIED     - 已通知待执行
  DIRTY        - 脏标记
  ALLOW_RECURSE - 允许递归
  PAUSED       - 暂停
  EVALUATED    - 已评估
```

---

## 九、面试题

### 面试题 1：watch 和 watchEffect 的区别是什么？

**参考答案**：
- `watch` 需要显式指定要监听的数据源（getter/ref/reactive），回调函数有 `newValue` 和 `oldValue` 参数
- `watchEffect` 自动收集依赖，回调函数没有这两个参数，只执行副作用逻辑
- `watch` 的回调默认不会立即执行（除非 `immediate: true`），`watchEffect` 默认立即执行
- `watch` 适合需要比较新旧值的场景，`watchEffect` 适合简单的响应式逻辑

### 面试题 2：Vue3 的批量更新是如何实现的？

**参考答案**：
1. 响应式变化触发 `Dep.notify()`
2. `notify()` 调用 `batch(sub)` 将 subscriber 加入 `batchedSub` 链表
3. 使用 `batchDepth` 计数器支持嵌套
4. `endBatch()` 时遍历 `batchedSub`，调用 `trigger()` 实际触发更新
5. 调度器保证整个批处理在一个微任务中完成，避免重复渲染

### 面试题 3：scheduler 的 pre、post、sync 三种模式分别是什么时候执行？

**参考答案**：
- **sync**：同步执行，调度器就是 `scheduler()` 本身，无任何缓冲
- **pre**（默认）：首次立即执行 `job()`，后续变化通过 `queueJob()` 排队，在组件更新前按 uid 顺序执行
- **post**：通过 `queuePostRenderEffect()` 加入 post 队列，在 DOM 更新完成后执行

执行顺序：pre 队列 → 组件渲染 → post 队列

### 面试题 4：watch 的 cleanup 机制是如何工作的？

**参考答案**：
1. 回调函数接收第三个参数 `onCleanup`
2. `onCleanup(fn)` 调用 `onWatcherCleanup()` 将清理函数存入 `cleanupMap`
3. 清理函数在以下时机执行：
   - 下次回调执行前（调用 `cleanup()`）
   - `watchHandle.stop()` 时（调用 `effect.onStop()`）
4. 使用 `WeakMap` 关联 watcher 和 cleanup 函数，避免内存泄漏

### 面试题 5：ReactiveEffect 的状态标志位有什么作用？

**参考答案**：
- `ACTIVE`：标记 effect 是否处于活跃状态，stop 时清除
- `RUNNING`：防止递归执行，在 run() 时设置
- `TRACKING`：标记是否正在追踪依赖
- `NOTIFIED`：标记是否已加入批处理队列，防止重复
- `DIRTY`：标记是否需要重新执行
- `ALLOW_RECURSE`：允许在自身触发时递归（watch 回调需要）
- `PAUSED`：暂停状态，trigger 时加入 `pausedQueueEffects`
- `EVALUATED`：computed 特有，标记是否已评估过

这些标志位通过位运算操作，效率高且节省内存。
