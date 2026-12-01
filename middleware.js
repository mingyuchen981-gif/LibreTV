import { sha256 } from './js/sha256.js'; // 需新建或引入SHA-256实现

// Vercel Middleware to inject environment variables
export default async function middleware(request) {
  // 内部请求（由本 middleware 自己 fetch 发起，带 bypass 标记）直接放行，
  // 否则 fetch(request) 会重新触发本 middleware，造成自我循环、Vercel 报 508。
  if (request.headers.get('x-libretv-middleware-bypass')) {
    return; // Let the request pass through unchanged
  }

  // Get the URL from the request
  const url = new URL(request.url);
  
  // Only process HTML pages
  const isHtmlPage = url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  if (!isHtmlPage) {
    return; // Let the request pass through unchanged
  }

  // Fetch the original response（带 bypass 标记，避免再次触发本 middleware）
  const innerRequest = new Request(request);
  innerRequest.headers.set('x-libretv-middleware-bypass', '1');
  const response = await fetch(innerRequest);
  
  // Check if it's an HTML response
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html')) {
    return response; // Return the original response if not HTML
  }

  // Get the HTML content
  const originalHtml = await response.text();
  
  // Replace the placeholder with actual environment variable
  // If PASSWORD is not set, replace with empty string
  const password = process.env.PASSWORD || '';
  let passwordHash = '';
  if (password) {
    passwordHash = await sha256(password);
  }
  
  // 替换密码占位符
  let modifiedHtml = originalHtml.replace(
    'window.__ENV__.PASSWORD = "{{PASSWORD}}";',
    `window.__ENV__.PASSWORD = "${passwordHash}"; // SHA-256 hash`
  );

  // 只转发安全的响应头：不要原样转发 content-encoding / content-length。
  // response.text() 已经把 gzip/br 解压成明文，若还按原头声明
  // content-encoding: gzip（且 content-length 是压缩后的长度），
  // 浏览器会按 gzip 解码明文而报错（Safari：“无法解码原始数据”）、
  // 或一直等剩余字节而挂起。去掉这两项，让运行时按新 body 重新算。
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(modifiedHtml, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export const config = {
  // 只对 HTML 页面跑 middleware（注入 PASSWORD 哈希）。
  // 静态资源（/css、/js、/libs、/image、manifest.json 等）不走 middleware，
  // 由 Vercel 直接按静态文件 serving；否则会被 middleware 拦截而 404，
  // 页面就没样式、JS 也加载不出来。
  matcher: ['/', '/index.html', '/player.html', '/about.html', '/watch.html'],
};