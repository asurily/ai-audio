const seedanceSource = { name: '火山方舟', url: 'https://docs.volcengine.com/docs/ark/model-pricing?lang=zh' };
const minimaxSource = { name: 'MiniMax 开放平台', url: 'https://platform.minimax.cn/docs/pricing/overview#视频生成' };
const qianwenSource = model => ({ name: '千问 AI 平台', url: `https://platform.qianwenai.com/docs/models/${model}` });

// 费率为人民币公开按量价。Seedance 的两列分别为无视频输入、有视频输入（元/百万 token）。
const seedanceRates = {
  'Doubao-Seedance-2.5': { '480P': [70, 42], '720P': [70, 42], '1080P': [77, 46] },
  'Doubao-Seedance-2.0': { '480P': [46, 28], '720P': [46, 28], '1080P': [51, 31] },
  'Doubao-Seedance-2.0-fast': { '480P': [37, 22], '720P': [37, 22] },
  'Doubao-Seedance-2.0-mini': { '480P': [23, 14], '720P': [23, 14] },
};
// 与方舟公开的输出尺寸表对应。横竖互换的比例像素数相同。
const seedanceSizes = {
  '480P': { '16:9': [854, 480], '4:3': [752, 560], '1:1': [640, 640], '21:9': [992, 432] },
  '720P': { '16:9': [1280, 720], '4:3': [1112, 834], '1:1': [960, 960], '21:9': [1470, 630] },
  '1080P': { '16:9': [1920, 1080], '4:3': [1664, 1248], '1:1': [1440, 1440], '21:9': [2206, 946] },
};
// 按秒计费的模型使用 [输出视频单价, 输入视频单价]。
const happywanRates = {
  happywan: { '480P': [0.30, 0.30], '720P': [0.60, 0.60], '1080P': [1.20, 1.20] },
  'happywan-prime': { '480P': [0.45, 0.27], '720P': [0.90, 0.54], '1080P': [1.80, 1.08] },
};
const minimaxRates = {
  'MiniMax-H3': { video: { '2K': [0.80, 0.80], '768P': [0.50, 0.50] }, freeImages: 5, imageRate: 0.20 },
  'MiniMax-H3-Highspeed': { video: { '768P': [0.40, 0.40], '480P': [0.26, 0.26] }, freeImages: 5, imageRate: 0.20 },
  'MiniMax-H3-Lite': { video: { '768P': [0.26, 0.26], '480P': [0.16, 0.16] }, freeImages: 5, imageRate: 0.13 },
  'MiniMax-H3-Max': { video: { '768P': [0.50, 0.97], '480P': [0.33, 0.37] }, freeImages: 2, imageRate: 0.50 },
};

export function estimateVideoCost({ model, providerId, protocol, duration, resolution, ratio,
  hasReferenceVideo = false, referenceVideoSeconds, imageCount = 0 }) {
  const seedance = Object.hasOwn(seedanceRates, model);
  const happywan = Object.hasOwn(happywanRates, model);
  const minimax = Object.hasOwn(minimaxRates, model) ? minimaxRates[model] : null;
  if (!seedance && !happywan && !minimax) return null;

  const source = seedance ? seedanceSource : happywan ? qianwenSource(model) : minimaxSource;
  const referenceOnly = seedance || (happywan ? providerId !== 'qianwen' || protocol !== 'dashscope'
    : providerId !== 'minimax' || protocol !== 'minimax-v2');
  const estimate = { source, referenceOnly };
  const defaultResolution = seedance ? '720P' : happywan ? '1080P' : Object.keys(minimax.video)[0];
  const quality = (resolution || defaultResolution).toUpperCase();
  const rates = seedance ? seedanceRates[model][quality] : happywan ? happywanRates[model][quality] : minimax.video[quality];
  if (!rates) return { ...estimate, reason: '所选分辨率暂无公开单价' };
  if (hasReferenceVideo && (!Number.isFinite(referenceVideoSeconds) || referenceVideoSeconds <= 0)) {
    return { ...estimate, reason: '需要参考视频总时长', needsReferenceDuration: true };
  }
  const inputSeconds = hasReferenceVideo ? referenceVideoSeconds : 0;
  const smart = happywan && duration === -1;
  if (!smart && (!Number.isFinite(duration) || duration <= 0)) return { ...estimate, reason: '需要有效的输出时长' };

  if (seedance) {
    const sizes = { ...seedanceSizes[quality] };
    if (quality === '480P' && model !== 'Doubao-Seedance-2.5') sizes['16:9'] = [864, 496];
    const landscape = { '9:16': '16:9', '3:4': '4:3' }[ratio] || ratio;
    const dimensions = ratio === 'adaptive' ? Object.values(sizes) : [sizes[landscape]].filter(Boolean);
    if (!dimensions.length) return { ...estimate, reason: '需要有效的画面比例' };
    // 按官表的估算下限，含视频时，最低 token 对应向上取整后的 5/3 倍输出时长。
    const seconds = hasReferenceVideo ? Math.max(duration + inputSeconds, Math.ceil(duration * 5 / 3)) : duration;
    const unitPrice = rates[hasReferenceVideo ? 1 : 0];
    const prices = dimensions.map(([width, height]) => seconds * width * height * 24 / 1024 * unitPrice / 1_000_000);
    return { ...estimate, min: Math.min(...prices), max: Math.max(...prices), resolution: quality, inputSeconds };
  }

  const [outputRate, inputRate] = rates;
  const billableImages = minimax ? Math.max(0, imageCount - minimax.freeImages) : 0;
  const inputCost = inputSeconds * inputRate + (minimax ? billableImages * minimax.imageRate : 0);
  return { ...estimate, min: (smart ? 2 : duration) * outputRate + inputCost,
    max: (smart ? 45 : duration) * outputRate + inputCost, resolution: quality, inputSeconds, billableImages };
}
