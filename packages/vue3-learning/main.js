import { createApp, ref, reactive, computed, watch, onMounted } from 'vue'
import './style.css'

// 创建一个简单的 Vue 应用用于学习调试
const App = {
  setup() {
    // 响应式数据
    const count = ref(0)
    const user = reactive({
      name: 'Vue3 Learner',
      age: 25
    })

    // 计算属性
    const doubledCount = computed(() => count.value * 2)

    // 方法
    const increment = () => {
      count.value++
    }

    const updateUser = () => {
      user.age++
    }

    // 监听器
    watch(count, (newVal, oldVal) => {
      console.log(`count changed from ${oldVal} to ${newVal}`)
    })

    // 生命周期
    onMounted(() => {
      console.log('App mounted!', user)
    })

    return {
      count,
      user,
      doubledCount,
      increment,
      updateUser
    }
  },
  template: `
    <div class="container">
      <h1>Vue3 源码学习</h1>

      <div class="card">
        <h2>计数器</h2>
        <p>Count: {{ count }}</p>
        <p>Doubled: {{ doubledCount }}</p>
        <button @click="increment">+1</button>
      </div>

      <div class="card">
        <h2>响应式对象</h2>
        <p>Name: {{ user.name }}</p>
        <p>Age: {{ user.age }}</p>
        <button @click="updateUser">Age++</button>
      </div>
    </div>
  `
}

const app = createApp(App)
app.mount('#app')
