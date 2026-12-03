// Shared by the server and browser so restored scripts receive the same checks.
const normalize = (text) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const speechLabel = /(?:旁白|对白|台词|独白|解说|配音|播报|说话|说道|说)[^：:\n；;]{0,12}[：:]\s*([^\n；;]+)/gu;
const silent = /^(?:无|没有|不含|无需|无旁白|无对白|无台词|无配音|仅环境音|只有环境音)[。.!！\s]*$/u;
export function spokenLines(shot) {
  if (Array.isArray(shot.speech)) return shot.speech.map((line) => ({ text: line.text, speaker: line.speaker, source: 'speech' }));
  // Legacy scripts: only extract explicitly labelled speech; sound effects may also be quoted.
  return [...String(shot.audio || '').matchAll(speechLabel)].flatMap((match) => {
    const text = match[1].trim();
    if (silent.test(text)) return [];
    return [{ speaker: '旧版台词', text: text.replace(/^[“「『"']|[”」』"']$/gu, ''), source: 'audio' }];
  });
}
function similarity(a, b) {
  const grams = (text) => new Set(Array.from({ length: text.length - 1 }, (_, i) => text.slice(i, i + 2)));
  const left = grams(a); const right = grams(b);
  return 2 * [...left].filter((gram) => right.has(gram)).length / (left.size + right.size);
}
export function reviewScript(script) {
  const issues = [];
  const seen = [];
  const add = (code, shots, message, suggestion, evidence = '', severity = 'warning') => {
    if (!issues.some((issue) => issue.code === code && issue.shots.join() === shots.join() && issue.evidence === evidence)) issues.push({ code, severity, shots, message, suggestion, evidence });
  };
  script.shots.forEach((shot, index) => {
    const number = index + 1;
    const lines = spokenLines(shot);
    if (!Array.isArray(shot.speech)) add('legacy_audio', [number], '旧版脚本未将台词与环境音分开，无法确认所有朗读内容。', '使用 AI 复核或按自检修正，将台词移到独立台词字段。', shot.audio);
    const units = [];
    for (const [lineIndex, line] of lines.entries()) {
      const full = normalize(line.text);
      if (!full || silent.test(line.text)) continue;
      units.push({ text: line.text, normalized: full, lineIndex, whole: true });
      const sentences = line.text.split(/[。！？!?；;\n]+/u).map((text) => text.trim()).filter(Boolean);
      if (sentences.length > 1) units.push(...sentences.map((text) => ({ text, normalized: normalize(text), lineIndex, whole: false })).filter((unit) => unit.normalized.length >= 4));
      if (Array.isArray(shot.speech)) {
        for (const [field, label] of [['audio', '环境音'], ['style', '统一风格'], ['scene', '画面描述']]) {
          const value = field === 'style' ? script.style : shot[field];
          if (full.length >= 4 && normalize(value || '').includes(full)) add('speech_in_description', [number], `台词同时出现在${label}与台词字段，可能被重复读出。`, '台词原文只在台词字段出现一次，其他位置只描述动作或声音效果。', line.text);
        }
      }
    }
    // Compare each utterance and sentence, including repetitions inside a single shot.
    const current = [];
    for (const unit of units) {
      if (unit.normalized.length < 2) continue;
      for (const previous of [...seen, ...current]) {
        if (previous.shot === number && previous.lineIndex === unit.lineIndex && (previous.whole || unit.whole)) continue;
        const exact = previous.normalized === unit.normalized;
        const similar = !exact && Math.min(previous.normalized.length, unit.normalized.length) >= 8 && similarity(previous.normalized, unit.normalized) >= .8;
        if (exact || similar) add(exact ? 'duplicate_speech' : 'similar_speech', [...new Set([previous.shot, number])], exact ? '发现重复台词，可能被朗读多次。' : '发现近似重复台词，请核对是否在重复表达。', '保留一次完整表达；跨镜头延续时，只写尚未读出的部分。若是刻意重复，请人工确认。', exact ? unit.text : `${previous.text} / ${unit.text}`, exact ? 'error' : 'warning');
      }
      current.push({ ...unit, shot: number });
    }
    seen.push(...current);
    const spokenLength = lines.reduce((sum, line) => sum + normalize(line.text).length, 0);
    if (spokenLength > shot.duration * 5) add('speech_too_long', [number], `台词约 ${spokenLength} 字，镜头仅 ${shot.duration} 秒，可能读不完。`, '缩短台词或重新分配镜头时长（按每秒约 5 字粗略检查，实际语速需试听）。');
    if (Array.isArray(shot.speech) && /(?:旁白|对白|台词|配音|说道)[：:“「"]/u.test(shot.audio)) add('mixed_audio', [number], '环境音字段仍包含疑似台词指令。', '把所有要读出的文字移到台词字段；环境音只写音乐、音效和延续方式。', shot.audio);
  });
  return { issues, scope: '自动检查：重复 / 近似台词、台词多处出现、朗读时长和声音字段。语义与实际发声仍需 AI 复核或试听。' };
}
