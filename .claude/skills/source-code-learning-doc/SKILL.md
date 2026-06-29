---
name: source-code-learning-doc
description: Use when creating source code learning documentation, explaining framework/library internals, or writing study notes about code architecture
---

# Source Code Learning Documentation

## Overview

编写源码学习文档的核心原则：**流程为主，代码为辅**。文档要让读者理解代码的设计思想和执行流程，而不是堆砌源码。

## Target Audience

**前置知识**：
- 熟悉 JavaScript ES6+ 语法
- 了解 TypeScript 基础类型
- 有实际使用过 Vue3 的经验

**读者收获**：
- 理解框架底层设计思想
- 掌握阅读大型项目源码的方法
- 能够举一反三应用到其他框架

## When to Use

- 编写框架/库的源码学习文档
- 解释某个模块的工作原理
- 创建技术学习笔记（如"Vue3 编译器原理"）
- 需要展示源码并配以流程讲解

## Depth Levels

| 等级 | 含义 | 适用场景 |
|------|------|----------|
| 🌱 入门 | 核心概念 + 整体流程 | 快速了解 |
| 🌲 深入 | 关键源码 + 细节分析 | 彻底理解 |
| 🌳 精通 | 边界情况 + 性能优化 + 源码导航 | 面试冲刺 |

## Core Principles

### 1. 先探索，后编写

**必须先读取源码，确认代码存在且正确**：

```bash
# 使用 grep/Read 确认函数、变量存在于源码
grep -n "functionName" /path/to/source.ts
Read /path/to/source.ts --line-offset 100 --limit 50
```

**禁止**：
- 凭空创造代码片段
- 基于猜测或记忆编写源码
- 从其他文档复制未验证的代码

### 2. 文档结构：以流程为主线

```
一、模块概述
   - 这个模块做什么
   - 在整体架构中的位置
   - 核心概念解释
   - 目标读者和学习路径

二、核心流程（用文字 + ASCII 图讲解）
   - 流程步骤分解
   - 状态转换图
   - 数据流转图

三、完整示例（早期给出具体案例，建立具象认知）
   - 输入 → 输出的具体例子
   - 完整的代码生成示例

四、关键源码解析
   - 标注源码位置
   - 关键片段 + 注释
   - 过长的函数只保留核心部分

五、概念速查表
   - 关键函数/类一览
   - 源码位置索引

六、总结
   - 一句话概括核心思想

（可选）七、高频面试题
   - 根据主题决定是否添加
   - 覆盖核心原理、细节追问、边界情况
```

### 3. 源码片段处理原则

**只贴关键片段**：

```typescript
// ✅ 正确：保留核心逻辑，标注位置
/** 源码位置: packages/core/src/parser.ts:1028 **/
export function baseParse(input: string): RootNode {
  reset()
  tokenizer.parse(currentInput)  // ← 核心：启动解析
  return root
}

// ❌ 错误：大段代码全量贴出
export function baseParse(input: string, options?: ParserOptions): RootNode {
  reset()
  currentInput = input
  currentOptions = extend({}, defaultParserOptions)
  if (options) {
    let key: keyof ParserOptions
    for (key in options) {
      if (options[key] != null) {
        currentOptions[key] = options[key]
      }
    }
  }
  // ... (过多无关代码)
}
```

**注释原则**：
- 解释「为什么」而非「是什么」
- 标注关键变量的含义
- 说明条件分支的用途

### 4. 流程讲解技巧

#### 图示类型选择

| 场景 | 推荐图示 |
|------|----------|
| 数据流转 | `输入 → 处理 → 输出` 流程图 |
| 状态转换 | 状态机图（ASCII 方框+箭头） |
| 调用关系 | 时序图（左侧组件 → 右侧组件） |
| 层次结构 | 树形结构或缩进图 |
| 对比场景 | 左右两栏对照 |

#### 使用 ASCII 图展示状态转换

```
状态机读取 "<div class='box'>"
┌─────────────────────────────────┐
│  Text ──(遇到<)──→ BeforeTagName │
│  BeforeTagName ──(字母)──→ InTagName │
│  InTagName ──(空格)──→ BeforeAttrName │
└─────────────────────────────────┘
```

#### 使用对比展示优化效果

```
静态提升前：每次 render 都创建新的 VNode
静态提升后：静态节点只创建一次
```

#### 完整的代码生成示例

```javascript
// 输入模板
<div>{{ msg }}</div>

// 生成的代码（有逐行注释）
function render(_ctx) {
  return _createElementVNode("div", null,
    _toDisplayString(_ctx.msg)  // 插值转换
  )
}
```

### 5. 避免的两个极端

| 极端 | 问题 | 正确做法 |
|------|------|----------|
| 纯文字讲解 | 抽象难懂 | 配源码片段 |
| 纯代码堆砌 | 看不下去 | 配流程图 + 文字讲解 |
| 大段源码 | 找不到重点 | 只贴关键片段 + 注释 |

## Document Template

```markdown
# 模块名称：XXX 原理

## 一、概述（200字以内）

用 2-3 句话说明：
- 这个模块做什么
- 核心价值是什么
- 适合哪个深度等级 🌱/🌲/🌳

## 二、核心流程

### 2.1 流程概览

```
输入 → 阶段1处理 → 中间状态 → 阶段2处理 → 输出
```

### 2.2 详细步骤

#### 步骤1：XXX

**要解决的问题**：
...

**执行过程**（配 ASCII 图）：
```
...
```

**源码片段**（`path/to/file.ts:行号`）：
```typescript
// 核心代码 + 注释
```

#### 步骤2：XXX
...

## 三、完整示例

**输入**：
```html
<!-- 具体示例 -->
```

**处理过程**：
...

**输出**：
```javascript
// 生成的代码
```

## 四、关键源码解析

> 根据需要选择性地深入关键代码段，每段配合流程图讲解

## 五、关键概念速查

| 概念 | 含义 | 源码位置 |
|------|------|----------|
| FunctionName | 做什么 | `path:123` |
| ClassName | 做什么 | `path:456` |

## 六、总结

一句话概括核心思想。

---

## 七、高频面试题（可选章节）

> 根据主题决定是否添加。若添加，覆盖核心原理、细节追问、边界情况。

### Q1：核心问题（10-15字）

**答案要点**（3 行以内）：
...

**详细解释**：
第一步...
第二步...
（配合 ASCII 图或源码片段）

### Q2：...

### Q3：...

### Q4：...

### Q5：...

### 面试题设计原则

| 维度 | 覆盖内容 |
|------|----------|
| 原理类 | 为什么要这样做？核心思想是什么？ |
| 细节类 | 某个变量为什么这样设计？边界条件如何处理？ |
| 对比类 | 和 X 方案相比有什么优势？ |
| 实战类 | 如何应用到实际开发中？ |
| 追问类 | 如果去掉某个步骤会怎样？ |

**要求**：
1. **5 道题目**：覆盖核心原理、细节追问、边界情况
2. **完整回答**：直接点明答案核心，逐步深入，关键位置指向源码
3. **形式**：问→答，不超过 3 段
```

## Common Mistakes

| 错误 | 问题 | 正确做法 |
|------|------|----------|
| 源码未验证 | 代码可能不存在或错误 | 先用 grep/Read 确认 |
| 大段源码 | 读者迷失 | 只贴核心片段 |
| 无流程图 | 抽象难懂 | 添加 ASCII 流程图 |
| 只有代码 | 缺乏背景 | 配文字讲解 |
| 伪代码 | 非真实实现 | 必须来自真实源码 |
| 缺少深度标记 | 读者不知适合哪种程度 | 根据内容添加 🌱/🌲/🌳 |

## Verification Checklist

完成文档后自检：

- [ ] 所有源码片段都通过 `grep` 或 `Read` 验证过
- [ ] 源码位置标注正确（文件路径:行号）
- [ ] 每个阶段都有文字流程讲解
- [ ] 包含至少一个 ASCII 流程图/状态图
- [ ] 有完整的输入→输出示例
- [ ] 有关键概念速查表
- [ ] 文档存放在 `packages/doc/` 目录下
- [ ] 标注了适合的深度等级 🌱/🌲/🌳
- [ ] 包含 5 道高频面试题（如适用），附完整回答

## Quick Reference

**探索源码的命令**：

```bash
# 查找函数定义
grep -n "function\|const.*=" /path/*.ts | head -20

# 查看文件特定行
Read /path/file.ts --offset 100 --limit 50

# 查找枚举定义
grep -n "enum.*Name" /path/*.ts

# 列出目录结构
ls -la /path/to/module/src/
```

**文档存放位置**：
- `packages/doc/` 文件夹
- 格式为 `.md`，文件名根据内容自取