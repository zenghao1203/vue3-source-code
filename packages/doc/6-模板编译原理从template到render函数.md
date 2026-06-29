# Vue3 模板编译原理：从 template 到 render 函数

## 一、概述

Vue3 的模板编译是将 HTML 风格的模板字符串转换为 JavaScript render 函数的核心模块。这一过程发生在**构建时**（通过 `vue-loader` 或 `vue-tsc`），将模板编译为高效的渲染函数，使得运行时无需解析模板即可直接执行。

**核心价值**：通过模板编译，Vue3 能够：
1. 分析模板结构，生成静态提升的代码
2. 识别动态节点，进行精细化的依赖追踪
3. 生成优化的 render 函数，减少虚拟 DOM 的开销

**深度等级**：🌲 深入

**前置知识**：JavaScript ES6+、TypeScript 基础、了解 Vue3 的使用经验

---

## 二、核心流程概览

### 2.1 编译三阶段架构

```
┌─────────────────────────────────────────────────────────────────────┐
│                        Vue3 模板编译流程                              │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│   ┌──────────┐    ┌──────────┐    ┌──────────┐    ┌──────────────┐ │
│   │  模板字符串 │ → │  Parse   │ → │ Transform │ → │   Codegen    │ │
│   │ Template │    │   解析    │    │    转换    │    │   代码生成    │ │
│   └──────────┘    └──────────┘    └──────────┘    └──────────────┘ │
│        │               │               │                  │         │
│        │          ┌────┴────┐     ┌────┴────┐        ┌────┴────┐    │
│        │          │   AST   │     │  优化   │        │ Render  │    │
│        │          │  抽象语法树│     │ 静态提升│        │  函数   │    │
│        │          └─────────┘     └─────────┘        └─────────┘    │
│        │               │               │                  │         │
│        ▼               ▼               ▼                  ▼         │
│   "<div>{{msg}}</div>"  { type: ELEMENT,  v-if/v-for   function     │
│                            tag: "div",   处理           render(){   │
│                            children:[] }  动态节点       return ... │
│                                        }                 }         │
└─────────────────────────────────────────────────────────────────────┘
```

### 2.2 入口函数解析

**源码位置**: `packages/compiler-core/src/compile.ts:67-122`

```typescript
export function baseCompile(
  source: string | RootNode,
  options: CompilerOptions = {},
): CodegenResult {
  // 1. 参数标准化处理
  const prefixIdentifiers = !__BROWSER__ && 
    (options.prefixIdentifiers === true || options.mode === 'module')

  // 2. Parse 阶段：将模板字符串转为 AST
  const ast = isString(source) 
    ? baseParse(source, resolvedOptions) 
    : source

  // 3. Transform 阶段：获取转换预设
  const [nodeTransforms, directiveTransforms] = getBaseTransformPreset(prefixIdentifiers)

  // 4. Transform 阶段：执行转换
  transform(ast, {
    // 合并内置转换和用户自定义转换
    nodeTransforms: [...nodeTransforms, ...(options.nodeTransforms || [])],
    directiveTransforms: extend({}, directiveTransforms, options.directiveTransforms || {}),
    // ... 其他选项
  })

  // 5. Codegen 阶段：生成渲染函数
  return generate(ast, resolvedOptions)
}
```

**流程说明**：
- `baseCompile` 是核心入口，接收模板字符串和编译选项
- 返回包含 `code`（生成的代码）和 `ast`（抽象语法树）的结果

---

## 三、Parse 阶段：词法分析 + 语法分析

### 3.1 Tokenizer 状态机

Parse 阶段的核心是**状态机式的 Tokenizer**（词法分析器）。它逐字符读取模板，根据字符类型和当前状态决定跳转。

**源码位置**: `packages/compiler-core/src/tokenizer.ts:86-138`

```typescript
export enum State {
  Text = 1,                    // 文本状态

  // 插值状态
  InterpolationOpen,           // 遇到 {{
  Interpolation,              // 插值内部
  InterpolationClose,         // 遇到 }}

  // 标签状态
  BeforeTagName,              // 遇到 <
  InTagName,                  // 标签名中
  InSelfClosingTag,           // 自闭合标签
  BeforeClosingTagName,       // 开始闭合标签
  InClosingTagName,           // 闭合标签名中

  // 属性状态
  BeforeAttrName,             // 属性名前
  InAttrName,                // 属性名中
  InDirName,                 // 指令名中 (v-)
  InDirArg,                  // 指令参数中
  InDirDynamicArg,            // 动态指令参数 [:xxx]
  InDirModifier,             // 指令修饰符中
  AfterAttrName,             // 属性名后
  BeforeAttrValue,           // 属性值前
  InAttrValueDq,             // 双引号属性值
  InAttrValueSq,             // 单引号属性值
  InAttrValueNq,             // 无引号属性值

  // 注释和 CDATA
  InCommentLike,             // 注释中
  // ... 其他状态
}
```

### 3.2 状态转换图

```
┌─────────────────────────────────────────────────────────────────┐
│                    Tokenizer 状态转换                            │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   初始 "some text <div class='box'>{{msg}}</div>"              │
│                                                                 │
│   Text ────────────────────────────────────────────→ Text       │
│     │                                                  ▲        │
│     ├──(遇到 <)─────────────────────────────────────│         │
│     ▼                                                     │        │
│   BeforeTagName                                           │        │
│     │                                                     │        │
│     ├──(普通字符)──→ InTagName ──(空格)──→ BeforeAttrName  │        │
│     │                        │              │              │        │
│     │                        │              ├──(v-)──→ InDirName   │
│     │                        │              │              │        │
│     │                        │              └──([)──→ InDirDynamicArg│
│     │                        │                             │        │
│     │                        │←──(/)── InSelfClosingTag    │        │
│     │                        │                             │        │
│     └──(/)───────────────────│──→ BeforeClosingTagName ────┘        │
│                               │                                   │
│   InTagName ←───(字母数字)────┘                                    │
│     │                                                               │
│     └──(遇到 {{)───────────────────────→ InterpolationOpen         │
│                                                  │                 │
│                                                  ▼                 │
│                                               Interpolation        │
│                                                  │                 │
│                                                  └──(遇到 }})─────→Text
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### 3.3 Parser 核心逻辑

**源码位置**: `packages/compiler-core/src/parser.ts:1028-1079`

```typescript
export function baseParse(input: string, options?: ParserOptions): RootNode {
  // 重置解析器状态
  reset()
  currentInput = input

  // 合并默认选项和用户选项
  currentOptions = extend({}, defaultParserOptions)
  if (options) {
    // ... 合并逻辑
  }

  // 设置解析模式（base/html/sfc）
  tokenizer.mode = currentOptions.parseMode === 'html'
    ? ParseMode.HTML
    : currentOptions.parseMode === 'sfc'
      ? ParseMode.SFC
      : ParseMode.BASE

  // 创建根节点
  const root = (currentRoot = createRoot([], input))

  // 启动 Tokenizer，开始解析
  tokenizer.parse(currentInput)

  // 压缩空白字符
  root.children = condenseWhitespace(root.children)

  return root
}
```

### 3.4 标签解析流程

**源码位置**: `packages/compiler-core/src/parser.ts:139-188`

```typescript
// 1. 解析开始标签名
onopentagname(start, end) {
  const name = getSlice(start, end)
  currentOpenTag = {
    type: NodeTypes.ELEMENT,
    tag: name,
    ns: currentOptions.getNamespace(name, stack[0], currentOptions.ns),
    tagType: ElementTypes.ELEMENT,  // 待闭合时修正
    props: [],
    children: [],
    loc: getLoc(start - 1, end),
    codegenNode: undefined,
  }
}

// 2. 标签解析结束（遇到 >）
onopentagend(end) {
  endOpenTag(end)  // 处理开标签的收尾工作
}

// 3. 自闭合标签
onselfclosingtag(end) {
  const name = currentOpenTag!.tag
  currentOpenTag!.isSelfClosing = true
  endOpenTag(end)
  // 自闭合标签直接触发闭合处理
  if (stack[0] && stack[0].tag === name) {
    onCloseTag(stack.shift()!, end)
  }
}

// 4. 闭合标签
onclosetag(start, end) {
  const name = getSlice(start, end)
  // 从栈中匹配对应的开标签
  for (let i = 0; i < stack.length; i++) {
    if (e.tag.toLowerCase() === name.toLowerCase()) {
      // 弹出栈中元素并处理
      for (let j = 0; j <= i; j++) {
        const el = stack.shift()!
        onCloseTag(el, end, j < i)
      }
      break
    }
  }
}
```

### 3.5 指令解析详解

**源码位置**: `packages/compiler-core/src/parser.ts:201-246`

```typescript
// 解析指令名（v-开头的属性）
ondirname(start, end) {
  const raw = getSlice(start, end)

  // 解析指令简写
  const name =
    raw === '.' || raw === ':' ? 'bind'      // :foo → v-bind:foo
    : raw === '@' ? 'on'                     // @click → v-on:click
    : raw === '#' ? 'slot'                   // #slot → v-slot:slot
    : raw.slice(2)                           // v-xxx → xxx

  if (inVPre || name === '') {
    // 在 v-pre 环境中，指令作为普通属性处理
    currentProp = { type: NodeTypes.ATTRIBUTE, name: raw, ... }
  } else {
    // 创建指令节点
    currentProp = {
      type: NodeTypes.DIRECTIVE,
      name,              // 指令名称（bind/on/if/for...）
      rawName: raw,      // 原始名称（v-bind/:）
      exp: undefined,     // 指令表达式（待填充）
      arg: undefined,     // 指令参数（待填充）
      modifiers: [],      // 修饰符（.stop/.prevent...）
      loc: getLoc(start),
    }
  }
}

// 解析指令参数
ondirarg(start, end) {
  if (start === end) return
  const arg = getSlice(start, end)

  if (inVPre && !isVPre(currentProp!)) {
    // v-pre 环境，追加到属性名
    ;(currentProp as AttributeNode).name += arg
  } else {
    // 判断是否为动态参数 [dynamicArg]
    const isStatic = arg[0] !== `[`
    ;(currentProp as DirectiveNode).arg = createExp(
      isStatic ? arg : arg.slice(1, -1),  // 去掉 [] 或直接使用
      isStatic,
      getLoc(start, end),
      isStatic ? ConstantTypes.CAN_STRINGIFY : ConstantTypes.NOT_CONSTANT,
    )
  }
}

// 解析指令修饰符
ondirmodifier(start, end) {
  const mod = getSlice(start, end)
  if ((currentProp as DirectiveNode).name === 'slot') {
    // slot 的修饰符特殊处理
    ;(arg as SimpleExpressionNode).content += '.' + mod
  } else {
    // 普通修饰符
    const exp = createSimpleExpression(mod, true, getLoc(start, end))
    ;(currentProp as DirectiveNode).modifiers.push(exp)
  }
}
```

---

## 四、AST 结构详解

### 4.1 节点类型枚举

**源码位置**: `packages/compiler-core/src/ast.ts:29-61`

```typescript
export enum NodeTypes {
  ROOT,                 // 根节点
  ELEMENT,              // HTML 元素
  TEXT,                 // 文本节点
  COMMENT,              // 注释节点
  SIMPLE_EXPRESSION,    // 简单表达式（如 :title="msg"）
  INTERPOLATION,        // 插值（如 {{ msg }}）
  ATTRIBUTE,            // HTML 属性
  DIRECTIVE,            // 指令

  // 容器类型
  COMPOUND_EXPRESSION,  // 复合表达式（文本 + 插值混合）
  IF,                   // v-if 条件块
  IF_BRANCH,            // v-if 的分支
  FOR,                  // v-for 循环
  TEXT_CALL,            // 文本调用（带 codegen）

  // Codegen 阶段使用
  VNODE_CALL,           // createVNode/createElementBlock 调用
  JS_CALL_EXPRESSION,   // JS 函数调用
  JS_OBJECT_EXPRESSION, // JS 对象
  JS_ARRAY_EXPRESSION,  // JS 数组
  JS_FUNCTION_EXPRESSION, // JS 函数表达式
  JS_CONDITIONAL_EXPRESSION, // 三元表达式
  JS_CACHE_EXPRESSION,  // 缓存表达式（v-once）
}
```

### 4.2 AST 节点结构

```
┌─────────────────────────────────────────────────────────────────┐
│                     AST 节点层次结构                             │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   RootNode (根节点)                                             │
│   ├── type: ROOT                                                │
│   ├── source: string (原始模板)                                  │
│   ├── children: TemplateChildNode[]                              │
│   ├── helpers: Set<symbol> (需要的 runtime helper)              │
│   ├── components: string[] (使用的组件名)                         │
│   ├── directives: string[] (使用的指令名)                        │
│   ├── hoists: JSChildNode[] (静态提升的节点)                      │
│   ├── codegenNode: TemplateChildNode (根节点的 codegen)          │
│   └── ...                                                       │
│                                                                 │
│   ├── ElementNode (元素节点)                                     │
│   │   ├── type: ELEMENT                                          │
│   │   ├── tag: string (标签名)                                   │
│   │   ├── tagType: ElementTypes (ELEMENT/COMPONENT/SLOT/TEMPLATE)│
│   │   ├── ns: Namespace (HTML/SVG/MATH_ML)                       │
│   │   ├── props: (AttributeNode | DirectiveNode)[]              │
│   │   ├── children: TemplateChildNode[]                          │
│   │   └── codegenNode: VNodeCall | SimpleExpressionNode         │
│   │                                                             │
│   ├── DirectiveNode (指令节点)                                   │
│   │   ├── type: DIRECTIVE                                        │
│   │   ├── name: string (bind/on/if/for/model...)                │
│   │   ├── rawName: string (原始名 v-bind/:/@)                   │
│   │   ├── exp: ExpressionNode (指令表达式)                       │
│   │   ├── arg: ExpressionNode (指令参数)                        │
│   │   └── modifiers: SimpleExpressionNode[] (修饰符列表)         │
│   │                                                             │
│   ├── InterpolationNode (插值节点)                               │
│   │   ├── type: INTERPOLATION                                    │
│   │   └── content: ExpressionNode                               │
│   │                                                             │
│   ├── IfNode (v-if 节点)                                         │
│   │   ├── type: IF                                              │
│   │   ├── branches: IfBranchNode[]                              │
│   │   └── codegenNode: ConditionalExpression                    │
│   │                                                             │
│   ├── ForNode (v-for 节点)                                       │
│   │   ├── type: FOR                                             │
│   │   ├── source: ExpressionNode (循环源)                        │
│   │   ├── valueAlias: ExpressionNode (item 别名)                 │
│   │   ├── keyAlias: ExpressionNode (key 别名)                    │
│   │   ├── children: TemplateChildNode[]                          │
│   │   └── codegenNode: ForCodegenNode                           │
│   │                                                             │
│   └── TextNode (文本节点)                                        │
│       ├── type: TEXT                                             │
│       └── content: string                                       │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## 五、Transform 阶段：语义分析与优化

### 5.1 Transform 架构

Transform 阶段是**语义转换**的核心，它遍历 AST，对每个节点应用一系列转换插件，识别动态内容，生成优化的 codegenNode。

**源码位置**: `packages/compiler-core/src/transform.ts:334-356`

```typescript
export function transform(root: RootNode, options: TransformOptions): void {
  // 1. 创建转换上下文
  const context = createTransformContext(root, options)

  // 2. 深度优先遍历 AST，执行转换
  traverseNode(root, context)

  // 3. 静态提升（可选）
  if (options.hoistStatic) {
    cacheStatic(root, context)
  }

  // 4. 生成根节点 codegen
  if (!options.ssr) {
    createRootCodegen(root, context)
  }

  // 5. 收集元信息
  root.helpers = new Set([...context.helpers.keys()])
  root.components = [...context.components]
  root.directives = [...context.directives]
  root.imports = context.imports
  root.hoists = context.hoists
  root.temps = context.temps
  root.cached = context.cached
  root.transformed = true
}
```

### 5.2 Transform 预设

**源码位置**: `packages/compiler-core/src/compile.ts:32-63`

```typescript
export function getBaseTransformPreset(prefixIdentifiers?: boolean): TransformPreset {
  return [
    // NodeTransform 列表（节点级转换）
    [
      transformVBindShorthand,    // :title="msg" → v-bind:title="msg"
      transformOnce,              // v-once 处理
      transformIf,               // v-if/v-else-if/v-else 处理
      transformMemo,             // v-memo 处理
      transformFor,             // v-for 处理
      ...(__COMPAT__ ? [transformFilter] : []),  // 2.x 兼容
      ...(!__BROWSER__ && prefixIdentifiers
        ? [trackVForSlotScopes, transformExpression]  // 表达式转换
        : __BROWSER__ && __DEV__
          ? [transformExpression]
          : []),
      transformSlotOutlet,       // <slot> 处理
      transformElement,          // 元素转换（生成 VNodeCall）
      trackSlotScopes,           // slot 作用域追踪
      transformText,             // 文本节点转换
    ],

    // DirectiveTransform 映射（指令级转换）
    {
      on: transformOn,           // v-on 转换
      bind: transformBind,       // v-bind 转换
      model: transformModel,     // v-model 转换
    },
  ]
}
```

### 5.3 v-if 转换详解

**源码位置**: `packages/compiler-core/src/transforms/vIf.ts:44-82`

```typescript
export const transformIf: NodeTransform = createStructuralDirectiveTransform(
  /^(?:if|else|else-if)$/,  // 匹配 if/else-if/else
  (node, dir, context) => {
    return processIf(node, dir, context, (ifNode, branch, isRoot) => {
      // 计算分支的 key（处理 v-else-if 链）
      const siblings = context.parent!.children
      let key = 0
      let i = siblings.indexOf(ifNode)
      while (i-- >= 0) {
        if (siblings[i]?.type === NodeTypes.IF) {
          key += siblings[i].branches.length
        }
      }

      // 退出时执行的回调
      return () => {
        if (isRoot) {
          // 创建条件表达式三元组
          ifNode.codegenNode = createCodegenNodeForBranch(branch, key, context)
        } else {
          // v-else-if: 挂到前一个条件分支的 alternate 上
          const parentCondition = getParentCondition(ifNode.codegenNode!)
          parentCondition.alternate = createCodegenNodeForBranch(
            branch, key + ifNode.branches.length - 1, context
          )
        }
      }
    })
  },
)
```

**v-if 转换生成的 codegen 结构**：

```
┌─────────────────────────────────────────────────────────────────┐
│         v-if="show" 转换后的条件表达式结构                        │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   JS_CONDITIONAL_EXPRESSION                                     │
│   ├── test: show (v-if 条件)                                     │
│   ├── consequent: createVNode(...) (show 为 true 时)            │
│   └── alternate: v-else-if="ok" ? ... : v-else ? ...          │
│                                                                 │
│   生成的 render 函数代码：                                        │
│   return _show                                                   │
│     ? _createElementVNode("div", ...)                           │
│     : _ok                                                        │
│       ? _createCommentVNode("v-if", true)                        │
│       : _createElementVNode("span", ...)                        │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### 5.4 v-for 转换详解

**源码位置**: `packages/compiler-core/src/transforms/vFor.ts:52-250`

```typescript
export const transformFor: NodeTransform = createStructuralDirectiveTransform(
  'for',
  (node, dir, context) => {
    const { helper } = context
    return processFor(node, dir, context, forNode => {
      // 创建 renderList 调用
      const renderExp = createCallExpression(helper(RENDER_LIST), [
        forNode.source,  // 循环源
      ])

      // v-for 生成 fragment
      forNode.codegenNode = createVNodeCall(
        context,
        helper(FRAGMENT),
        undefined,
        renderExp,           // 作为 children
        fragmentFlag,         // PatchFlags
        undefined,
        undefined,
        true /* isBlock */,
        !isStableFragment,
        false /* isComponent */,
      )

      // 退出回调：完成循环体的 codegen
      return () => {
        let childBlock: BlockCodegenNode

        // 判断是否需要 fragment 包装
        if (needFragmentWrapper) {
          childBlock = createVNodeCall(
            context,
            helper(FRAGMENT),
            keyProperty ? createObjectExpression([keyProperty]) : undefined,
            node.children,
            PatchFlags.STABLE_FRAGMENT,
            // ...
          )
        } else {
          // 普通元素：直接用子元素的 codegenNode
          childBlock = children[0].codegenNode as VNodeCall
        }

        // 添加循环函数
        renderExp.arguments.push(
          createFunctionExpression(
            createForLoopParams(forNode.parseResult),
            childBlock,
            true /* force newline */,
          )
        )
      }
    })
  },
)
```

**v-for 生成的 codegen**：

```
┌─────────────────────────────────────────────────────────────────┐
│       <div v-for="(item, index) in list" :key="index">         │
│              转换后的结构                                         │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│   VNODE_CALL (fragment)                                         │
│   ├── tag: FRAGMENT                                             │
│   ├── children: RENDER_LIST (list, (item, index) => {           │
│   │   return createVNodeCall(                                  │
│   │     "div",                                                 │
│   │     { key: index },                                        │
│   │     [item],                                                │
│   │     ...                                                    │
│   │   )                                                        │
│   │ })                                                         │
│   └── isBlock: true                                            │
│                                                                 │
│   生成的 render 函数代码：                                        │
│   return _createElementBlock(                                   │
│     _Fragment,                                                 │
│     null,                                                       │
│     _renderList(list, (item, index) => {                        │
│       return _createElementVNode("div", { key: index }, [item]) │
│     }),                                                         │
│     ...                                                         │
│   )                                                             │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### 5.5 v-bind 转换详解

**源码位置**: `packages/compiler-core/src/transforms/vBind.ts:15-73`

```typescript
export const transformBind: DirectiveTransform = (dir, _node, context) => {
  const { modifiers, loc } = dir
  const arg = dir.arg!
  let { exp } = dir

  // 空表达式处理
  if (exp && exp.type === NodeTypes.SIMPLE_EXPRESSION && !exp.content.trim()) {
    context.onError(createCompilerError(ErrorCodes.X_V_BIND_NO_EXPRESSION, loc))
    exp = undefined
  }

  // 动态参数处理 [:attrName]
  if (arg.type !== NodeTypes.SIMPLE_EXPRESSION) {
    arg.children.unshift(`(`)
    arg.children.push(`) || ""`)
  } else if (!arg.isStatic) {
    arg.content = arg.content ? `${arg.content} || ""` : `""`
  }

  // .camel 修饰符：自动驼峰化
  if (modifiers.some(mod => mod.content === 'camel')) {
    arg.content = camelize(arg.content)
  }

  // .prop / .attr 修饰符
  if (!context.inSSR) {
    if (modifiers.some(mod => mod.content === 'prop')) {
      injectPrefix(arg, '.')   // .prop → .prop
    }
    if (modifiers.some(mod => mod.content === 'attr')) {
      injectPrefix(arg, '^')   // .attr → ^attr
    }
  }

  return {
    props: [createObjectProperty(arg, exp!)],
  }
}
```

### 5.6 v-on 转换详解

**源码位置**: `packages/compiler-core/src/transforms/vOn.ts:29-180`

```typescript
export const transformOn: DirectiveTransform = (dir, node, context) => {
  const { loc, modifiers, arg } = dir

  // 1. 处理事件名
  let eventName: ExpressionNode
  if (arg.type === NodeTypes.SIMPLE_EXPRESSION && arg.isStatic) {
    // 静态事件名：自动转换
    const rawName = arg.content
    const eventString =
      // 非元素 或 vnode 事件 或 无大写 → 驼峰化
      rawName.startsWith('vue:')
        ? `vnode-${rawName.slice(4)}`
        : toHandlerKey(camelize(rawName))
    eventName = createSimpleExpression(eventString, true, arg.loc)
  } else {
    // 动态事件名
    eventName = createCompoundExpression([
      `${context.helperString(TO_HANDLER_KEY)}(`,
      arg,
      `)`,
    ])
  }

  // 2. 处理处理器表达式
  let exp = dir.exp
  if (exp && !exp.content.trim()) exp = undefined

  // 判断是否需要缓存
  let shouldCache = context.cacheHandlers && !exp && !context.inVOnce

  if (exp) {
    const isMemberExp = isMemberExpression(exp)
    const isInlineStatement = !(isMemberExp || isFnExpression(exp))
    const hasMultipleStatements = exp.content.includes(';')

    // 3. 前缀标识符处理（模块模式）
    if (!__BROWSER__ && context.prefixIdentifiers) {
      if (isInlineStatement) context.addIdentifiers(`$event`)
      exp = processExpression(exp, context, ...)
      if (isInlineStatement) context.removeIdentifiers(`$event`)
    }

    // 4. 内联语句包装为箭头函数
    if (isInlineStatement || (shouldCache && isMemberExp)) {
      exp = createCompoundExpression([
        `$event => ${hasMultipleStatements ? `{` : `(`}`,
        exp,
        hasMultipleStatements ? `}` : `)`,
      ])
    }
  }

  // 5. 缓存处理
  if (shouldCache) {
    exp = context.cache(exp)
  }

  // 6. 生成属性
  return {
    props: [createObjectProperty(eventName, exp!)],
  }
}
```

### 5.7 动态节点与静态节点

```
┌─────────────────────────────────────────────────────────────────┐
│              动态节点 vs 静态节点 区分                           │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  静态节点（编译时确定）                                           │
│  ├── 纯文本节点                                                  │
│  ├── 无插值的普通 HTML 属性                                       │
│  ├── 不涉及响应式变量的表达式                                      │
│  └── 会被静态提升到 render 函数外部                                │
│                                                                 │
│  动态节点（运行时需要追踪）                                       │
│  ├── {{ message }} 插值                                          │
│  ├── v-bind:xxx="expr"                                          │
│  ├── v-on:click="handler"                                       │
│  ├── v-if/v-show/v-for                                          │
│  └── :[dynamic-attr]="value" 动态参数                            │
│                                                                 │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ PatchFlag 优化机制                                          ││
│  │                                                             ││
│  │ createVNode("div", {                                        ││
│  │   class: "static-class",           // 静态属性，无 PatchFlag  ││
│  │   style: { color: "red" },        // 静态属性，无 PatchFlag  ││
│  │   id: _hoisted_1,                 // 静态提升的节点         ││
│  │ }, children, 1 /* TEXT */)        // 动态文本子节点          ││
│  │                                                             ││
│  │ PatchFlag = 1 意味着只需要比较文本内容                        ││
│  │ PatchFlag = 8 意味着只需要比较 class                          ││
│  │ PatchFlag = 16 意味着只需要比较 style                         ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## 六、Codegen 阶段：生成 render 函数

### 6.1 Codegen 入口

**源码位置**: `packages/compiler-core/src/codegen.ts:283-406`

```typescript
export function generate(
  ast: RootNode,
  options: CodegenOptions = {},
): CodegenResult {
  // 1. 创建 codegen 上下文
  const context = createCodegenContext(ast, options)

  // 2. 根据模式生成不同的前导代码
  if (mode === 'module') {
    genModulePreamble(ast, context, genScopeId, isSetupInlined)
  } else {
    genFunctionPreamble(ast, context)
  }

  // 3. 生成 render 函数签名
  const functionName = ssr ? `ssrRender` : `render`
  const args = ssr
    ? ['_ctx', '_push', '_parent', '_attrs']
    : ['_ctx', '_cache']

  // 4. 进入 render 函数体
  if (isSetupInlined) {
    push(`(${signature}) => {`)
  } else {
    push(`function ${functionName}(${signature}) {`)
  }
  indent()

  // 5. with 语句（函数模式）
  if (useWithBlock) {
    push(`with (_ctx) {`)
    indent()
    // 生成 helper 声明
    if (hasHelpers) {
      push(`const { ${helpers.map(aliasHelper).join(', ')} } = _Vue`)
    }
  }

  // 6. 生成组件/指令解析语句
  if (ast.components.length) {
    genAssets(ast.components, 'component', context)
  }
  if (ast.directives.length) {
    genAssets(ast.directives, 'directive', context)
  }

  // 7. 生成 VNode 树
  if (!ssr) {
    push(`return `)
  }
  if (ast.codegenNode) {
    genNode(ast.codegenNode, context)
  } else {
    push(`null`)
  }

  // 8. 收尾
  deindent()
  push(`}`)

  return { ast, code: context.code, preamble: ..., map: ... }
}
```

### 6.2 节点代码生成

**源码位置**: `packages/compiler-core/src/codegen.ts:650-745`

```typescript
function genNode(node: CodegenNode | symbol | string, context: CodegenContext) {
  // 处理符号（runtime helper）
  if (isSymbol(node)) {
    context.push(context.helper(node))
    return
  }

  switch (node.type) {
    case NodeTypes.ELEMENT:
    case NodeTypes.IF:
    case NodeTypes.FOR:
      // 这些节点必须有 codegenNode
      genNode(node.codegenNode!, context)
      break

    case NodeTypes.VNODE_CALL:
      genVNodeCall(node, context)
      break

    case NodeTypes.TEXT:
      genText(node, context)
      break

    case NodeTypes.SIMPLE_EXPRESSION:
      genExpression(node, context)
      break

    case NodeTypes.INTERPOLATION:
      genInterpolation(node, context)
      break

    case NodeTypes.JS_CALL_EXPRESSION:
      genCallExpression(node, context)
      break

    case NodeTypes.JS_CONDITIONAL_EXPRESSION:
      genConditionalExpression(node, context)
      break

    case NodeTypes.JS_FUNCTION_EXPRESSION:
      genFunctionExpression(node, context)
      break

    // ... 其他类型
  }
}
```

### 6.3 VNode 调用生成

**源码位置**: `packages/compiler-core/src/codegen.ts:817-878`

```typescript
function genVNodeCall(node: VNodeCall, context: CodegenContext) {
  const { push, helper, pure } = context
  const { tag, props, children, patchFlag, dynamicProps, directives, isBlock } = node

  // 1. 包装 withDirectives（如果有指令）
  if (directives) {
    push(helper(WITH_DIRECTIVES) + `(`)
  }

  // 2. 打开 block（块级更新优化）
  if (isBlock) {
    push(`(${helper(OPEN_BLOCK)}(), `)
  }

  // 3. PURE 注解（Tree-shaking）
  if (pure) {
    push(PURE_ANNOTATION)
  }

  // 4. 选择 helper 函数
  const callHelper = isBlock
    ? getVNodeBlockHelper(context.inSSR, isComponent)
    : getVNodeHelper(context.inSSR, isComponent)
  push(helper(callHelper) + `(`)

  // 5. 生成参数列表
  genNodeList(genNullableArgs([tag, props, children, patchFlag, dynamicProps]), context)

  push(`)`)

  // 6. 闭合 block
  if (isBlock) {
    push(`)`)
  }

  // 7. 闭合 withDirectives
  if (directives) {
    push(`, `)
    genNode(directives, context)
    push(`)`)
  }
}
```

---

## 七、完整示例：从模板到 render 函数

### 7.1 示例模板

```html
<div class="container" :class="dynClass" @click="handleClick">
  <h1>{{ title }}</h1>
  <p v-if="showContent">{{ content }}</p>
  <ul v-for="item in list" :key="item.id">
    <li>{{ item.name }}</li>
  </ul>
</div>
```

### 7.2 编译流程图解

```
┌─────────────────────────────────────────────────────────────────────┐
│                     完整编译流程示例                                  │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  【Phase 1: Parse】                                                  │
│                                                                     │
│  Input:                                                             │
│  '<div class="container" :class="dynClass" @click="handleClick">'  │
│    + '<h1>{{ title }}</h1>'                                         │
│    + '<p v-if="showContent">{{ content }}</p>'                      │
│    + '<ul v-for="item in list" :key="item.id">'                     │
│    +   '<li>{{ item.name }}</li>'                                  │
│    + '</ul>'                                                        │
│  '</div>'                                                           │
│                                                                     │
│  Tokenizer 状态流转:                                                 │
│  Text → BeforeTagName → InTagName → BeforeAttrName → InDirName     │
│  → InAttrValueDq → Text → InterpolationOpen → Interpolation → ...   │
│                                                                     │
│  Output AST:                                                        │
│  RootNode {                                                         │
│    children: [                                                      │
│      ElementNode {                                                  │
│        tag: "div",                                                  │
│        props: [                                                     │
│          AttributeNode { name: "class", value: "container" },       │
│          DirectiveNode { name: "bind", arg: "class", exp: "dynClass"},│
│          DirectiveNode { name: "on", arg: "click", exp: "handleClick"}│
│        ],                                                            │
│        children: [                                                  │
│          ElementNode { tag: "h1", children: [Interpolation] },      │
│          IfNode { branches: [Branch { condition: showContent }] },   │
│          ForNode { source: list, children: [li] }                   │
│        ]                                                            │
│      }                                                              │
│    ]                                                                │
│  }                                                                  │
│                                                                     │
├─────────────────────────────────────────────────────────────────────┤
│  【Phase 2: Transform】                                              │
│                                                                     │
│  1. transformVBindShorthand: 无需处理                                │
│  2. transformOnce: 无需处理                                          │
│  3. transformIf:                                                    │
│     - IfNode { branches: [{ condition: showContent, codegenNode:    │
│         ConditionalExpression }] }                                   │
│  4. transformFor:                                                   │
│     - ForNode { source: list, codegenNode: VNodeCall(FRAGMENT) }    │
│  5. transformElement:                                               │
│     - 为每个元素生成 VNodeCall                                       │
│     - div: createElementVNode("div", { class, onClick })           │
│     - h1: createElementVNode("h1", null, [title])                   │
│     - ul: createElementVNode(Fragment, null, renderList(...))       │
│  6. transformText: 文本节点处理                                       │
│                                                                     │
│  Output Transformed AST:                                           │
│  RootNode {                                                         │
│    codegenNode: VNodeCall {                                         │
│      tag: "div",                                                   │
│      props: { class: "container", class: dynClass, onClick: handleClick },│
│      children: [                                                    │
│        VNodeCall(tag: "h1", children: [toDisplayString(title)]),    │
│        ConditionalExpression {                                      │
│          test: showContent,                                        │
│          consequent: toDisplayString(content),                     │
│          alternate: createCommentVNode()                           │
│        },                                                           │
│        VNodeCall {                                                  │
│          tag: Fragment,                                            │
│          children: renderList(list, (item) => VNodeCall {          │
│            tag: "li", children: [toDisplayString(item.name)]        │
│          })                                                         │
│        }                                                            │
│      ],                                                             │
│      patchFlag: 0                                                  │
│    }                                                                │
│  }                                                                  │
│                                                                     │
├─────────────────────────────────────────────────────────────────────┤
│  【Phase 3: Codegen】                                                │
│                                                                     │
│  Output render function:                                            │
│                                                                     │
│  function render(_ctx, _cache) {                                    │
│    return _withDirectives(                                          │
│      _openBlock(),                                                 │
│      _createElementBlock(                                          │
│        "div",                                                       │
│        _mergeProps(                                                │
│          { class: "container" },                                   │
│          { class: _ctx.dynClass },                                 │
│          { onClick: _ctx.handleClick }                             │
│        ),                                                           │
│        [                                                            │
│          _createElementVNode("h1", null, _toDisplayString(_ctx.title)),│
│          _ctx.showContent                                          │
│            ? _toDisplayString(_ctx.content)                        │
│            : _createCommentVNode("v-if", true),                    │
│          _createElementBlock(                                       │
│            _Fragment,                                              │
│            null,                                                   │
│            _renderList(_ctx.list, (item) =>                       │
│              _createElementVNode("li", null,                       │
│                _toDisplayString(item.name)                         │
│              )                                                      │
│            ),                                                       │
│            64 /* KEYED_FRAGMENT */                                  │
│          )                                                          │
│        ],                                                           │
│        8 /* CLASS | STYLE */                                        │
│      )                                                              │
│    )                                                                │
│  }                                                                  │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 八、关键概念速查

| 概念 | 含义 | 源码位置 |
|------|------|---------|
| `baseCompile` | 模板编译入口函数 | `compile.ts:67` |
| `baseParse` | 解析器入口，字符串→AST | `parser.ts:1028` |
| `transform` | Transform 阶段入口 | `transform.ts:334` |
| `generate` | Codegen 阶段入口 | `codegen.ts:283` |
| `NodeTypes` | AST 节点类型枚举 | `ast.ts:29` |
| `State` | Tokenizer 状态枚举 | `tokenizer.ts:86` |
| `createTransformContext` | 创建转换上下文 | `transform.ts:128` |
| `getBaseTransformPreset` | 获取转换预设 | `compile.ts:32` |
| `createVNodeCall` | 创建 VNode 调用节点 | `ast.ts` |
| `PatchFlags` | 虚拟 DOM 优化标志 | `@vue/shared` |

### 运行时 Helper 速查

| Helper | 用途 | 生成代码 |
|--------|------|---------|
| `CREATE_ELEMENT_VNODE` | 创建元素 VNode | `createVNode` |
| `CREATE_BLOCK` | 创建 Block | `createBlock` |
| `FRAGMENT` | 片段标记 | `Fragment` |
| `RENDER_LIST` | 渲染列表 | `renderList` |
| `TO_DISPLAY_STRING` | 转换为显示字符串 | `toDisplayString` |
| `OPEN_BLOCK` | 打开 Block | `openBlock` |
| `WITH_DIRECTIVES` | 包装指令 | `withDirectives` |

---

## 九、总结

Vue3 模板编译的**核心思想**是：**通过分阶段的转换，将声明式的模板转换为高效的 JavaScript 代码**。

- **Parse 阶段**：使用状态机式的 Tokenizer 将模板字符串转换为 AST
- **Transform 阶段**：深度优先遍历 AST，通过一系列转换插件识别动态内容，生成优化的 codegenNode
- **Codegen 阶段**：根据 codegenNode 生成最终的 render 函数代码

**关键优化**：
1. 静态提升：静态节点只创建一次
2. Block 机制：减少动态节点比较范围
3. PatchFlag：精细化的更新标志
4. 指令转换：v-if/v-for/v-bind/v-on 转换为优化的条件/循环/属性/事件处理

---

## 十、高频面试题

### Q1：Vue3 模板编译的三个阶段是什么？各自的作用是什么？

**答案要点**：
- **Parse（解析）**：将模板字符串转换为 AST，使用状态机进行词法分析
- **Transform（转换）**：深度优先遍历 AST，应用各种转换插件（v-if/v-for/v-bind/v-on 等），识别静态和动态内容
- **Codegen（代码生成）**：根据转换后的 AST 生成 render 函数代码

**详细解释**：
第一阶段 Parse 阶段由 `baseParse` 函数处理（`parser.ts:1028`），核心是 Tokenizer 状态机。第二阶段 Transform 阶段由 `transform` 函数处理（`transform.ts:334`），通过 NodeTransform 和 DirectiveTransform 两类转换器完成语义转换。第三阶段 Codegen 阶段由 `generate` 函数处理（`codegen.ts:283`），遍历 codegenNode 生成代码。

### Q2：v-if 和 v-show 的区别是什么？编译后有什么不同？

**答案要点**：
- v-if 是"真正的"条件渲染，会在编译时生成条件表达式
- v-show 只是切换元素的 display 样式，编译为普通的 style 属性设置

**详细解释**：
v-if 编译为条件表达式（`codegen.ts:979-1013`），如 `_ctx.show ? VNode : Comment`，在运行时通过切换分支实现。v-bind:style="display" 或直接设置 CSS 属性，编译时会被合并到元素的 props 中。

### Q3：Vue3 的 Block 机制是什么？有什么优势？

**答案要点**：
- Block 是一个带有 PatchFlag 的 VNode 节点
- Block 通过 `openBlock()` 和 `createBlock()` 创建
- Block 内部收集所有动态子节点，运行时直接批量更新

**详细解释**：
在 Codegen 阶段（`codegen.ts:817-878`），动态元素会被标记为 Block 并设置 PatchFlag。Block 收集其所有动态子节点，运行时 `openBlock()` 创建一个 Block 收集器，后续的 VNode 创建会自动被收集到这个 Block 中。这样更新时只需要比较 Block 内部的动态节点，实现精确打击。

### Q4：静态提升（Static Hoisting）是如何工作的？

**答案要点**：
- 静态节点（不涉及响应式数据的节点）被提升到 render 函数外部
- 静态提升的节点只创建一次，多个 render 调用共享
- 通过 `hoist` 函数实现

**详细解释**：
Transform 阶段完成后（`transform.ts:334-356`），如果开启了 `hoistStatic` 选项，`cacheStatic` 函数会遍历 AST 将静态节点提取到 `root.hoists` 数组中。Codegen 阶段（`codegen.ts:567-585`）将这些静态节点生成为 `_hoisted_1`, `_hoisted_2` 等常量，在 render 函数外部定义，实现复用。

### Q5：动态指令参数（如 `:[dynamicAttr]="value"`）是如何编译的？

**答案要点**：
- 动态指令参数在 Parse 阶段通过 `InDirDynamicArg` 状态识别
- Transform 阶段会对参数进行表达式转换
- Codegen 阶段将动态参数包装为计算表达式

**详细解释**：
在 Tokenizer 中（`parser.ts:248-262`），动态参数以 `[` 开头，被解析为 `InDirDynamicArg` 状态。在 `ondirarg` 回调中，检测到 `arg[0] !== '['` 判断为动态参数。在 `transform.ts` 的 `processExpression` 中处理动态参数的表达式转换。最终在 Codegen 阶段（`codegen.ts:801-802`），动态参数会生成为 `[dynamicAttr]` 形式，运行时计算得到实际的属性名。

---

**文档信息**：
- 源码版本：Vue 3.x (compiler-core)
- 深度等级：🌲 深入
- 编写日期：2026/06/29
