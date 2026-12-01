// giá-anime（ギア · 动漫）本地镜像优先加载
// 图片由 scripts/mirror-gia-anime.mjs 下载到 public/gia-mirror 并生成 manifest.json；
// 该目录被 .gitignore 忽略（第三方图片不入库）。manifest 不存在时自动全部回退 CDN。

type MirrorEntry = { thumbs?: string; img?: string; png?: string }
type MirrorManifest = { items: Record<string, MirrorEntry>; fullEntries?: number; totalEntries?: number }

let cache: Promise<MirrorManifest | null> | null = null

export function loadGiaMirror(): Promise<MirrorManifest | null> {
  if (!cache) {
    cache = fetch('/gia-mirror/manifest.json', { cache: 'no-cache' })
      .then((res) => (res.ok ? (res.json() as Promise<MirrorManifest>) : null))
      .catch(() => null)
  }
  return cache
}

type Mirrored = { id: string; 缩略图?: string; 预览图?: string; 原图?: string }

/** 把有本地副本的条目改成本地路径；没有副本的保持 CDN 地址不动 */
export function applyGiaMirror<T extends Mirrored>(items: T[], manifest: MirrorManifest | null): T[] {
  if (!manifest?.items) return items
  return items.map((item) => {
    const hit = manifest.items[item.id]
    if (!hit) return item
    // 原图 PNG 与预览图 WebP 同为 512×768（实测像素差 0.4%），未镜像 PNG 时直接用本地预览图
    const original = hit.png || hit.img
    return {
      ...item,
      ...(hit.thumbs ? { 缩略图: hit.thumbs } : null),
      ...(hit.img ? { 预览图: hit.img } : null),
      ...(original ? { 原图: original } : null),
    }
  })
}

export function isLocalMirrorUrl(url?: string): boolean {
  return Boolean(url && url.startsWith('/gia-mirror/'))
}
