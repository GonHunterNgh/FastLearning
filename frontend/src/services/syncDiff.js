// Tính danh sách id cần xóa dựa trên lần đồng bộ gần nhất thành công.
// Server KHÔNG suy diễn "payload thiếu = xóa" nữa — client gửi tường minh danh sách này.
export function computeDeletedIds(previousIds, items) {
  if (!previousIds) return [];
  const next = new Set((items || []).map((item) => item && item.id).filter(Boolean));
  return [...previousIds].filter((id) => !next.has(id));
}
