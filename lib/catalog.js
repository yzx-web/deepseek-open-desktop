'use strict';

// Pinned llama.cpp release verified to provide CPU/Vulkan x64 Windows archives and Linux archive.
const LLAMA_RELEASE = 'b13645';

const ENGINE_PACKAGES = {
  'win32-x64-cpu': {
    label: 'Windows CPU 通用版',
    file: `llama-${LLAMA_RELEASE}-bin-win-cpu-x64.zip`,
    archive: 'zip',
    url: `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE}/llama-${LLAMA_RELEASE}-bin-win-cpu-x64.zip`
  },
  'win32-x64-vulkan': {
    label: 'Windows Vulkan 显卡加速版',
    file: `llama-${LLAMA_RELEASE}-bin-win-vulkan-x64.zip`,
    archive: 'zip',
    url: `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE}/llama-${LLAMA_RELEASE}-bin-win-vulkan-x64.zip`
  },
  'linux-x64-cpu': {
    label: 'Linux CPU 版',
    file: `llama-${LLAMA_RELEASE}-bin-ubuntu-x64.tar.gz`,
    archive: 'tar.gz',
    url: `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE}/llama-${LLAMA_RELEASE}-bin-ubuntu-x64.tar.gz`
  },
  'darwin-arm64-cpu': {
    label: 'macOS Apple Silicon 版',
    file: `llama-${LLAMA_RELEASE}-bin-macos-arm64.tar.gz`,
    archive: 'tar.gz',
    url: `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE}/llama-${LLAMA_RELEASE}-bin-macos-arm64.tar.gz`
  }
};

// Every repo + filename below was verified against the Hugging Face repository API.
const OPEN_MODELS = [
  {
    id: 'deepseek-r1-distill-1.5b',
    name: 'DeepSeek-R1-Distill-Qwen-1.5B',
    shortName: 'DeepSeek R1 蒸馏 1.5B',
    repo: 'bartowski/DeepSeek-R1-Distill-Qwen-1.5B-GGUF',
    fileName: 'DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M.gguf',
    sizeBytes: 1117320800,
    badges: ['DeepSeek 开源蒸馏', '深度思考', '热门'],
    ramHint: '建议 4GB 以上内存',
    thinking: true,
    featured: true,
    desc: 'DeepSeek 官方开源蒸馏的小尺寸推理模型，回答前会展示深度思考过程，逻辑与数学表现出色。'
  },
  {
    id: 'qwen2.5-1.5b',
    name: 'Qwen2.5-1.5B-Instruct',
    shortName: '千问 Qwen2.5 1.5B',
    repo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF',
    fileName: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    sizeBytes: 1117320736,
    badges: ['极速轻量', '中文流畅'],
    ramHint: '建议 3GB 以上内存',
    thinking: false,
    desc: '通义千问开源轻量模型，下载快、启动快、内存占用低，老旧电脑也能流畅写作问答。'
  },
  {
    id: 'qwen2.5-coder-1.5b',
    name: 'Qwen2.5-Coder-1.5B-Instruct',
    shortName: '千问 Coder 代码 1.5B',
    repo: 'bartowski/Qwen2.5-Coder-1.5B-Instruct-GGUF',
    fileName: 'Qwen2.5-Coder-1.5B-Instruct-Q4_K_M.gguf',
    sizeBytes: 986048800,
    badges: ['代码专用', '体积最小'],
    ramHint: '建议 3GB 以上内存',
    thinking: false,
    desc: '专攻编程的开源模型，适合写代码、改 Bug、解释报错和写脚本。'
  },
  {
    id: 'qwen2.5-3b',
    name: 'Qwen2.5-3B-Instruct',
    shortName: '千问 Qwen2.5 3B',
    repo: 'bartowski/Qwen2.5-3B-Instruct-GGUF',
    fileName: 'Qwen2.5-3B-Instruct-Q4_K_M.gguf',
    sizeBytes: 1929903264,
    badges: ['均衡推荐', '效果更好'],
    ramHint: '建议 8GB 以上内存',
    thinking: false,
    recommended: true,
    desc: '速度与回答质量均衡的主力开源模型，日常问答、总结、文案创作都更合适。'
  },
  {
    id: 'deepseek-r1-distill-8b',
    name: 'DeepSeek-R1-Distill-Llama-8B',
    shortName: 'DeepSeek R1 蒸馏 8B',
    repo: 'bartowski/DeepSeek-R1-Distill-Llama-8B-GGUF',
    fileName: 'DeepSeek-R1-Distill-Llama-8B-Q4_K_M.gguf',
    sizeBytes: 4920736608,
    badges: ['DeepSeek 开源蒸馏', '深度思考', '高配置'],
    ramHint: '建议 16GB 以上内存',
    thinking: true,
    desc: '基于 Llama 的 80 亿参数 DeepSeek 开源蒸馏模型，推理能力更强，适合内存充裕的电脑。'
  },
  {
    id: 'qwen2.5-7b',
    name: 'Qwen2.5-7B-Instruct',
    shortName: '千问 Qwen2.5 7B',
    repo: 'bartowski/Qwen2.5-7B-Instruct-GGUF',
    fileName: 'Qwen2.5-7B-Instruct-Q4_K_M.gguf',
    sizeBytes: 4683074240,
    badges: ['高配全能', '长文写作'],
    ramHint: '建议 16GB 以上内存',
    thinking: false,
    desc: '综合能力更强的开源模型，适合深度写作、资料归纳和多轮复杂对话。'
  }
];

module.exports = { LLAMA_RELEASE, ENGINE_PACKAGES, OPEN_MODELS };
