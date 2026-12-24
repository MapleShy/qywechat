export const MSG_TYPES = [
  { value: 'text', label: '文本', desc: '纯文本，可用 <@userid> 提醒群成员' },
  { value: 'markdown', label: 'Markdown', desc: '标题、加粗、链接、引用、3 种字体颜色' },
  { value: 'markdown_v2', label: 'Markdown V2', desc: '支持表格、代码块、图片链接；不支持 @ 和字体颜色' },
  { value: 'image', label: '图片', desc: 'JPG / PNG，≤ 2MB' },
  { value: 'news', label: '图文', desc: '1–8 篇文章卡片，带标题、描述和链接' },
  { value: 'file', label: '文件', desc: '任意文件，5 字节–20MB' },
  { value: 'voice', label: '语音', desc: 'AMR 格式，≤ 2MB、≤ 60 秒' },
  { value: 'template_card', label: '模板卡片', desc: 'text_notice / news_notice 两种群机器人卡片' },
]

export const MSG_LABEL = Object.fromEntries(MSG_TYPES.map((t) => [t.value, t.label]))

export const SOURCE_LABEL = {
  manual: '手动发送',
  instant: '即时消息',
  workflow: '工作流',
  test: '通道测试',
}

export const TRIGGER_LABEL = {
  manual: '手动运行',
  schedule: '定时触发',
}

export const STATUS_LABEL = {
  running: '运行中',
  success: '成功',
  failed: '失败',
  skipped: '已跳过',
  pending: '等待中',
}

export const NODE_TYPES = {
  trigger: {
    label: '触发器',
    prefix: 'trigger',
    color: '#5b8cff',
    desc: '手动运行 / 定时调度',
    defaultName: '触发器',
    defaultConfig: () => ({
      schedule_enabled: false,
      cron: '0 9 * * *',
      timezone: 'Asia/Shanghai',
      inputs: [],
    }),
  },
  http: {
    label: 'HTTP 请求',
    prefix: 'http',
    color: '#4cc9f0',
    desc: '调用第三方接口，解析返回 JSON',
    defaultName: 'HTTP 请求',
    defaultConfig: () => ({
      method: 'GET',
      url: '',
      headers: [],
      query: [],
      auth_type: 'none',
      auth_token: '',
      auth_user: '',
      auth_pass: '',
      body_type: 'none',
      body: '',
      timeout: 20,
      fail_on_http_error: true,
    }),
  },
  script: {
    label: '运行脚本',
    prefix: 'script',
    color: '#b388ff',
    desc: '执行 Python / Node.js，stdin → stdout JSON',
    defaultName: '运行脚本',
    defaultConfig: () => ({ script_id: '', args: [], timeout: 30 }),
  },
  condition: {
    label: '条件判断',
    prefix: 'cond',
    color: '#ffd166',
    desc: '根据规则走“是 / 否”分支',
    defaultName: '条件判断',
    defaultConfig: () => ({ logic: 'and', rules: [{ left: '', op: 'eq', right: '' }] }),
  },
  switch: {
    label: '多分支',
    prefix: 'switch',
    color: '#f6a54c',
    desc: '按返回内容进入不同分支',
    defaultName: '多分支',
    defaultConfig: () => ({ cases: [{ name: '分支 1', logic: 'and', rules: [{ left: '', op: 'eq', right: '' }] }] }),
  },
  loop_start: {
    label: '循环开始',
    prefix: 'loop',
    color: '#39d98a',
    desc: 'ForEach 数组或固定次数循环（固定次数可设起始值与步长）',
    defaultName: '循环开始',
    defaultConfig: () => ({
      mode: 'foreach',
      items: '',
      count: 3,
      start: 0,
      step: 1,
      max_iterations: 200,
      item_var: 'item',
      index_var: 'index',
    }),
  },
  loop_end: {
    label: '循环结束',
    prefix: 'loopend',
    color: '#2bb673',
    desc: '循环体末端，收集本次结果并回到循环',
    defaultName: '循环结束',
    defaultConfig: () => ({ collect: '' }),
  },
  set_var: {
    label: '设置变量',
    prefix: 'var',
    color: '#f472b6',
    desc: '把模板结果保存为自定义变量',
    defaultName: '设置变量',
    defaultConfig: () => ({ name: 'my_var', value_type: 'auto', value: '' }),
  },
  template: {
    label: '拼接文本',
    prefix: 'tpl',
    color: '#f47c7c',
    desc: '把变量、接口返回拼成一段文字',
    defaultName: '拼接文本',
    defaultConfig: () => ({ template: '' }),
  },
  delay: {
    label: '延时',
    prefix: 'delay',
    color: '#8d99ae',
    desc: '等待 0–14400 秒（4 小时）再继续',
    defaultName: '延时',
    defaultConfig: () => ({ seconds: 3 }),
  },
  send_message: {
    label: '发送消息',
    prefix: 'send',
    color: '#22c55e',
    desc: '引用消息包或直接编辑单条消息，推送到群机器人',
    defaultName: '发送消息',
    defaultConfig: () => ({
      source: 'pack',
      pack_id: '',
      robot_ids: [],
      fail_on_error: true,
      var_values: {},
      static_values: {},
      inline_type: 'text',
      inline_config: { content: '', mentioned_list: [], mentioned_mobile_list: [] },
    }),
  },
}

export const NODE_PALETTE_GROUPS = [
  { title: '数据与动作', types: ['http', 'script', 'template', 'set_var', 'send_message', 'delay'] },
  { title: '逻辑控制', types: ['condition', 'switch', 'loop_start', 'loop_end'] },
]

export const RULE_OPS = [
  { value: 'eq', label: '等于' },
  { value: 'neq', label: '不等于' },
  { value: 'contains', label: '包含' },
  { value: 'not_contains', label: '不包含' },
  { value: 'gt', label: '大于' },
  { value: 'gte', label: '大于等于' },
  { value: 'lt', label: '小于' },
  { value: 'lte', label: '小于等于' },
  { value: 'in', label: '在列表中' },
  { value: 'not_in', label: '不在列表中' },
  { value: 'is_empty', label: '为空' },
  { value: 'is_not_empty', label: '不为空' },
  { value: 'exists', label: '存在' },
  { value: 'not_exists', label: '不存在' },
  { value: 'truthy', label: '为真' },
  { value: 'falsy', label: '为假' },
]

export const UNARY_OPS = new Set(['is_empty', 'is_not_empty', 'exists', 'not_exists', 'truthy', 'falsy'])

export const TIMEZONES = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Singapore',
  'UTC',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
]

export const WEEKDAYS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 0, label: '周日' },
]
