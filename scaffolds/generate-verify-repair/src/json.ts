/** 从模型文本里取出第一段 JSON 对象或数组。 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("模型输出为空");
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const source = fenced?.[1]?.trim() ?? trimmed;
  const start = source.search(/[{[]/);
  if (start < 0) throw new Error("无法解析为 JSON");
  const slice = source.slice(start);
  try {
    return JSON.parse(slice);
  } catch {
    const end = Math.max(slice.lastIndexOf("}"), slice.lastIndexOf("]"));
    if (end <= 0) throw new Error("无法解析为 JSON");
    try {
      return JSON.parse(slice.slice(0, end + 1));
    } catch {
      throw new Error("无法解析为 JSON");
    }
  }
}
