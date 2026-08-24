// Cloudflare Worker - 简化版优选工具
// 仅保留优选域名、优选IP、GitHub、上报和节点生成功能
// 修复记录：已修正 VMess 协议下节点名称包含中文导致 Error 1101 的问题

// 默认配置（可被 URL 参数覆盖；scu 还可被环境变量 env.scu 覆盖）
const ev = true;   // 默认启用VLESS协议
const transport = 'ws';  // 默认传输协议：ws 或 xhttp
const scu = 'https://url.v1.mk/sub';  // 订阅转换地址

const CF_HTTP_PORTS = [80, 8080, 8880, 2052, 2082, 2086, 2095];
const CF_HTTPS_PORTS = [443, 2053, 2083, 2087, 2096, 8443];
const XHTTP_MODES = new Set(['auto', 'packet-up', 'stream-up', 'stream-one']);
const XHTTP_DEFAULT_ALPN = 'h2';

// 默认优选域名列表
const directDomains = [
    { name: "带宽特化-vip.cf.3666888.xyz", domain: "vip.cf.3666888.xyz" },
    { name: "带宽特化-staticdelivery.nexusmods.com", domain: "staticdelivery.nexusmods.com" },
    { name: "带宽特化-freeyx.cloudflare88.eu.org", domain: "freeyx.cloudflare88.eu.org" },
    { name: "带宽特化-www.shopify.com", domain: "www.shopify.com" },
    { name: "延迟优化-saas.sin.fan", domain: "saas.sin.fan" },
    { name: "移动优化-bestcf.030101.xyz", domain: "bestcf.030101.xyz" },
    { domain: "store.ubi.com" },
    { domain: "a.cf.cname.vvhan.com" },
    { domain: "youxuan.cf.090227.xyz" },
    { domain: "cf.090227.xyz" },
    { domain: "cf.0sm.com" },
    { domain: "cfip.1323123.xyz" },
    { domain: "cf.877771.xyz" },
    { name: "cloudflare.182682.xyz", domain: "cloudflare.182682.xyz" },
    { domain: "cloudflare-ip.mofashi.ltd" },
    { domain: "xn--b6gac.eu.org" }
];

// 默认优选IP来源URL
const defaultIPURL = 'https://raw.githubusercontent.com/qwer-search/bestip/refs/heads/main/kejilandbestip.txt';

// UUID验证
function isValidUUID(str) {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    return uuidRegex.test(str);
}

function normalizeTransport(value) {
    return value === 'xhttp' ? 'xhttp' : 'ws';
}

function normalizeXhttpMode(value) {
    return XHTTP_MODES.has(value) ? value : 'auto';
}

function normalizeXhttpPadding(value) {
    if (!value) return '';
    const normalized = String(value).trim();
    const match = normalized.match(/^(\d+)(?:-(\d+))?$/);
    if (!match) return '';
    const min = Number(match[1]);
    const max = Number(match[2] || match[1]);
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < min || max > 4096) {
        return '';
    }
    return match[2] ? `${min}-${max}` : `${min}`;
}

function applyTransportParams(params, transportValue, xhttpMode) {
    params.set('type', transportValue);
    if (transportValue === 'xhttp') {
        params.set('mode', xhttpMode);
    }
}

function applyTransportConfig(config, transportValue, xhttpMode) {
    config.net = transportValue;
    if (transportValue === 'xhttp') {
        config.mode = xhttpMode;
    }
}

function formatLinkHost(host) {
    if (!host) return '';
    const normalized = String(host).replace(/^\[|\]$/g, '');
    return normalized.includes(':') ? `[${normalized}]` : normalized;
}

function buildNodeParams({ tls, host, path, transportValue, xhttpMode, xhttpPadding = '', includeEncryption = true }) {
    const params = new URLSearchParams();
    if (includeEncryption) {
        params.set('encryption', 'none');
    }
    params.set('security', tls ? 'tls' : 'none');
    if (tls) {
        params.set('sni', host);
        params.set('fp', 'chrome');
    }
    applyTransportParams(params, transportValue, xhttpMode);
    if (transportValue === 'xhttp' && tls) {
        params.set('alpn', XHTTP_DEFAULT_ALPN);
    }
    const normalizedPadding = normalizeXhttpPadding(xhttpPadding);
    if (transportValue === 'xhttp' && normalizedPadding) {
        params.set('x_padding_bytes', normalizedPadding);
        params.set('extra', JSON.stringify({ xPaddingBytes: normalizedPadding }));
    }
    params.set('host', host);
    params.set('path', path || '/');
    return params;
}

function parseOptimizedAddress(rawAddress, defaultPort = 443) {
    if (!rawAddress) return null;
    const raw = String(rawAddress).trim();
    if (!raw) return null;

    const hashIndex = raw.indexOf('#');
    const hostPart = hashIndex > -1 ? raw.slice(0, hashIndex).trim() : raw;
    const remark = hashIndex > -1 ? raw.slice(hashIndex + 1).trim() : '';

    let host = '';
    let port = defaultPort;

    if (hostPart.startsWith('[')) {
        const match = hostPart.match(/^\[([^\]]+)\](?::(\d+))?$/);
        if (!match) return null;
        host = match[1];
        port = parseInt(match[2] || defaultPort, 10);
    } else {
        const colonCount = (hostPart.match(/:/g) || []).length;
        if (colonCount >= 2) {
            host = hostPart;
        } else {
            const match = hostPart.match(/^(.+?)(?::(\d+))?$/);
            if (!match) return null;
            host = match[1];
            port = parseInt(match[2] || defaultPort, 10);
        }
    }

    if (!host || Number.isNaN(port)) return null;
    return { ip: host, port, name: remark || host };
}

function parseGeneratedProxyLink(link) {
    const node = parseNodeLink(link);
    if (!node) return null;

    return {
        ...node,
        name: node.name || '节点',
        host: node.host || node.server,
        sni: node.sni || node.host || node.server,
        path: node.path || '/',
        security: node.security || 'none',
        type: normalizeTransport(node.type),
        mode: normalizeXhttpMode(node.mode),
        alpn: node.alpn || '',
        fp: node.fp || ''
    };
}

function yamlQuote(value) {
    return JSON.stringify(String(value ?? ''));
}

function safeDecodePathSegment(value) {
    try {
        return decodeURIComponent(value);
    } catch (error) {
        return value;
    }
}

// 获取动态IP列表（支持IPv4/IPv6和运营商筛选）
async function fetchDynamicIPs(ipv4Enabled = true, ipv6Enabled = true, ispMobile = true, ispUnicom = true, ispTelecom = true) {
    const v4Url = "https://www.wetest.vip/page/cloudflare/address_v4.html";
    const v6Url = "https://www.wetest.vip/page/cloudflare/address_v6.html";
    let results = [];

    try {
        const fetchPromises = [];
        if (ipv4Enabled) {
            fetchPromises.push(fetchAndParseWetest(v4Url));
        } else {
            fetchPromises.push(Promise.resolve([]));
        }
        if (ipv6Enabled) {
            fetchPromises.push(fetchAndParseWetest(v6Url));
        } else {
            fetchPromises.push(Promise.resolve([]));
        }

        const [ipv4List, ipv6List] = await Promise.all(fetchPromises);
        results = [...ipv4List, ...ipv6List];

        // 按运营商筛选
        if (results.length > 0) {
            results = results.filter(item => {
                const isp = item.isp || '';
                if (isp.includes('移动') && !ispMobile) return false;
                if (isp.includes('联通') && !ispUnicom) return false;
                if (isp.includes('电信') && !ispTelecom) return false;
                return true;
            });
        }

        return results.length > 0 ? results : [];
    } catch (e) {
        return [];
    }
}

// 解析wetest页面
async function fetchAndParseWetest(url) {
    try {
        const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (!response.ok) return [];
        const html = await response.text();
        const results = [];
        const rowRegex = /<tr[\s\S]*?<\/tr>/g;
        const cellRegex = /<td data-label="线路名称">(.+?)<\/td>[\s\S]*?<td data-label="优选地址">([\d.:a-fA-F]+)<\/td>[\s\S]*?<td data-label="数据中心">(.+?)<\/td>/;

        let match;
        while ((match = rowRegex.exec(html)) !== null) {
            const rowHtml = match[0];
            const cellMatch = rowHtml.match(cellRegex);
            if (cellMatch && cellMatch[1] && cellMatch[2]) {
                const colo = cellMatch[3] ? cellMatch[3].trim().replace(/<.*?>/g, '') : '';
                results.push({
                    isp: cellMatch[1].trim().replace(/<.*?>/g, ''),
                    ip: cellMatch[2].trim(),
                    colo: colo
                });
            }
        }
        return results;
    } catch (error) {
        return [];
    }
}

// 整理成数组
async function 整理成数组(内容) {
    var 替换后的内容 = 内容.replace(/[	"'\r\n]+/g, ',').replace(/,+/g, ',');
    if (替换后的内容.charAt(0) == ',') 替换后的内容 = 替换后的内容.slice(1);
    if (替换后的内容.charAt(替换后的内容.length - 1) == ',') 替换后的内容 = 替换后的内容.slice(0, 替换后的内容.length - 1);
    const 地址数组 = 替换后的内容.split(',');
    return 地址数组;
}

// 请求优选API
async function 请求优选API(urls, 默认端口 = '443', 超时时间 = 3000) {
    if (!urls?.length) return [];
    const results = new Set();
    await Promise.allSettled(urls.map(async (url) => {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 超时时间);
            const response = await fetch(url, { signal: controller.signal });
            clearTimeout(timeoutId);
            let text = '';
            try {
                const buffer = await response.arrayBuffer();
                const contentType = (response.headers.get('content-type') || '').toLowerCase();
                const charset = contentType.match(/charset=([^\s;]+)/i)?.[1]?.toLowerCase() || '';

                // 根据 Content-Type 响应头判断编码优先级
                let decoders = ['utf-8', 'gb2312']; // 默认优先 UTF-8
                if (charset.includes('gb') || charset.includes('gbk') || charset.includes('gb2312')) {
                    decoders = ['gb2312', 'utf-8']; // 如果明确指定 GB 系编码，优先尝试 GB2312
                }

                // 尝试多种编码解码
                let decodeSuccess = false;
                for (const decoder of decoders) {
                    try {
                        const decoded = new TextDecoder(decoder).decode(buffer);
                        // 验证解码结果的有效性
                        if (decoded && decoded.length > 0 && !decoded.includes('\ufffd')) {
                            text = decoded;
                            decodeSuccess = true;
                            break;
                        } else if (decoded && decoded.length > 0) {
                            // 如果有替换字符 (U+FFFD)，说明编码不匹配，继续尝试下一个编码
                            continue;
                        }
                    } catch (e) {
                        // 该编码解码失败，尝试下一个
                        continue;
                    }
                }

                // 如果所有编码都失败或无效，尝试 response.text()
                if (!decodeSuccess) {
                    text = await response.text();
                }

                // 如果返回的是空或无效数据，返回
                if (!text || text.trim().length === 0) {
                    return;
                }
            } catch (e) {
                console.error('Failed to decode response:', e);
                return;
            }
            const lines = text.trim().split('\n').map(l => l.trim()).filter(l => l);
            const isCSV = lines.length > 1 && lines[0].includes(',');
            const IPV6_PATTERN = /^[^\[\]]*:[^\[\]]*:[^\[\]]/;
            if (!isCSV) {
                lines.forEach(line => {
                    const hashIndex = line.indexOf('#');
                    const [hostPart, remark] = hashIndex > -1 ? [line.substring(0, hashIndex), line.substring(hashIndex)] : [line, ''];
                    let hasPort = false;
                    if (hostPart.startsWith('[')) {
                        hasPort = /\]:(\d+)$/.test(hostPart);
                    } else {
                        const colonIndex = hostPart.lastIndexOf(':');
                        hasPort = colonIndex > -1 && /^\d+$/.test(hostPart.substring(colonIndex + 1));
                    }
                    const port = new URL(url).searchParams.get('port') || 默认端口;
                    results.add(hasPort ? line : `${hostPart}:${port}${remark}`);
                });
            } else {
                const headers = lines[0].split(',').map(h => h.trim());
                const dataLines = lines.slice(1);
                if (headers.includes('IP地址') && headers.includes('端口') && headers.includes('数据中心')) {
                    const ipIdx = headers.indexOf('IP地址'), portIdx = headers.indexOf('端口');
                    const remarkIdx = headers.indexOf('国家') > -1 ? headers.indexOf('国家') :
                        headers.indexOf('城市') > -1 ? headers.indexOf('城市') : headers.indexOf('数据中心');
                    const tlsIdx = headers.indexOf('TLS');
                    dataLines.forEach(line => {
                        const cols = line.split(',').map(c => c.trim());
                        if (tlsIdx !== -1 && cols[tlsIdx]?.toLowerCase() !== 'true') return;
                        const wrappedIP = IPV6_PATTERN.test(cols[ipIdx]) ? `[${cols[ipIdx]}]` : cols[ipIdx];
                        results.add(`${wrappedIP}:${cols[portIdx]}#${cols[remarkIdx]}`);
                    });
                } else if (headers.some(h => h.includes('IP')) && headers.some(h => h.includes('延迟')) && headers.some(h => h.includes('下载速度'))) {
                    const ipIdx = headers.findIndex(h => h.includes('IP'));
                    const delayIdx = headers.findIndex(h => h.includes('延迟'));
                    const speedIdx = headers.findIndex(h => h.includes('下载速度'));
                    const port = new URL(url).searchParams.get('port') || 默认端口;
                    dataLines.forEach(line => {
                        const cols = line.split(',').map(c => c.trim());
                        const wrappedIP = IPV6_PATTERN.test(cols[ipIdx]) ? `[${cols[ipIdx]}]` : cols[ipIdx];
                        results.add(`${wrappedIP}:${port}#CF优选 ${cols[delayIdx]}ms ${cols[speedIdx]}MB/s`);
                    });
                }
            }
        } catch (e) { }
    }));
    return Array.from(results);
}

// 从GitHub获取优选IP（保留原有功能，同时支持优选API）
async function fetchAndParseNewIPs(piu) {
    const url = piu || defaultIPURL;
    try {
        const response = await fetch(url);
        if (!response.ok) return [];
        const text = await response.text();
        const results = [];
        const lines = text.trim().replace(/\r/g, "").split('\n');
        const regex = /^([^:]+):(\d+)#(.*)$/;

        for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine) continue;
            const match = trimmedLine.match(regex);
            if (match) {
                results.push({
                    ip: match[1],
                    port: parseInt(match[2], 10),
                    name: match[3].trim() || match[1]
                });
            }
        }
        return results;
    } catch (error) {
        return [];
    }
}

// 解析 Base64 订阅内容（支持 nodejs-argo 生成的订阅）
async function parseBase64Subscription(url) {
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        if (!response.ok) return null;

        let text = await response.text();

        // 尝试 Base64 解码
        try {
            const decoded = atob(text.trim());
            if (decoded.includes('://')) {
                text = decoded;
            }
        } catch (e) {
            // 不是 Base64，直接使用原文
        }

        // 检查是否包含节点协议
        if (!text.includes('vless://') && !text.includes('vmess://') && !text.includes('trojan://')) {
            return null;
        }

        // 解析节点
        const lines = text.split('\n').filter(line => line.trim());
        const nodes = [];

        for (const line of lines) {
            const nodeInfo = parseNodeLink(line.trim());
            if (nodeInfo) nodes.push(nodeInfo);
        }

        return nodes.length > 0 ? nodes : null;
    } catch (error) {
        console.error('解析 Base64 订阅失败:', error);
        return null;
    }
}

// 解析单个节点链接，提取关键信息
function parseNodeLink(link) {
    try {
        if (link.startsWith('vless://') || link.startsWith('trojan://')) {
            // 解析 VLESS/Trojan 格式: protocol://uuid@server:port?params#name
            const protocol = link.startsWith('vless://') ? 'vless' : 'trojan';
            const withoutProtocol = link.replace(/^(vless|trojan):\/\//, '');
            const [mainPart, fragment] = withoutProtocol.split('#');
            const [userAndServer, queryString] = mainPart.split('?');
            const [uuid, serverPart] = userAndServer.split('@');

            // 解析服务器和端口
            let server, port;
            if (serverPart.startsWith('[')) {
                // IPv6 格式
                const match = serverPart.match(/\[([^\]]+)\]:(\d+)/);
                if (match) {
                    server = match[1];
                    port = parseInt(match[2]);
                }
            } else {
                const parts = serverPart.split(':');
                server = parts[0];
                port = parseInt(parts[1] || '443');
            }

            // 解析查询参数
            const params = new URLSearchParams(queryString || '');
            const host = params.get('host') || server;
            const sni = params.get('sni') || host;
            const path = params.get('path') || '/';
            const security = params.get('security') || 'tls';
            const type = params.get('type') || 'ws';
            const mode = params.get('mode') || 'auto';
            const alpn = params.get('alpn') || '';
            const fp = params.get('fp') || '';
            let xhttpPadding = normalizeXhttpPadding(params.get('x_padding_bytes'));
            if (!xhttpPadding && params.get('extra')) {
                try {
                    const extra = JSON.parse(params.get('extra'));
                    xhttpPadding = normalizeXhttpPadding(extra && extra.xPaddingBytes);
                } catch (e) {
                    xhttpPadding = '';
                }
            }

            return {
                protocol,
                uuid,
                server,
                port,
                host,       // Argo 隧道域名
                sni,
                path: decodeURIComponent(path),
                security,
                type,
                mode,
                alpn,
                fp,
                xhttpPadding,
                name: fragment ? decodeURIComponent(fragment) : server
            };
        } else if (link.startsWith('vmess://')) {
            // 解析 VMess 格式: vmess://base64_json
            const base64Part = link.replace('vmess://', '');
            let jsonStr;
            try {
                // 处理可能包含中文的编码
                jsonStr = decodeURIComponent(atob(base64Part).split('').map(c =>
                    '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)
                ).join(''));
            } catch (e) {
                jsonStr = atob(base64Part);
            }

            const config = JSON.parse(jsonStr);
            return {
                protocol: 'vmess',
                uuid: config.id,
                server: config.add,
                port: parseInt(config.port),
                host: config.host || config.add,
                sni: config.sni || config.host || config.add,
                path: config.path || '/',
                security: config.tls === 'tls' ? 'tls' : 'none',
                type: config.net || 'ws',
                mode: config.mode || 'auto',
                alpn: Array.isArray(config.alpn) ? config.alpn.join(',') : (config.alpn || ''),
                fp: config.fp || '',
                xhttpPadding: normalizeXhttpPadding(config.x_padding_bytes || (config.extra && config.extra.xPaddingBytes)),
                name: config.ps || config.add,
                aid: config.aid || '0'
            };
        }
    } catch (error) {
        console.error('解析节点链接失败:', error);
    }
    return null;
}

// 改写单条节点链接的名称（vless/trojan 改 URL 锚点，vmess 改 base64 JSON 的 ps 字段）
function renameNode(link, transform) {
    try {
        if (link.startsWith('vless://') || link.startsWith('trojan://')) {
            const hashIndex = link.indexOf('#');
            const base = hashIndex > -1 ? link.slice(0, hashIndex) : link;
            const oldName = hashIndex > -1 ? decodeURIComponent(link.slice(hashIndex + 1)) : '';
            return `${base}#${encodeURIComponent(transform(oldName))}`;
        }
        if (link.startsWith('vmess://')) {
            const b64 = link.slice(8);
            const jsonStr = decodeURIComponent(atob(b64).split('').map(c =>
                '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)
            ).join(''));
            const config = JSON.parse(jsonStr);
            config.ps = transform(config.ps || '');
            const out = JSON.stringify(config);
            return 'vmess://' + btoa(encodeURIComponent(out).replace(/%([0-9A-F]{2})/g,
                (m, p1) => String.fromCharCode('0x' + p1)));
        }
    } catch (e) { /* 保底返回原链接 */ }
    return link;
}

function applyNamePrefix(link, prefix) {
    return renameNode(link, oldName => `${prefix} ${oldName}`.trim());
}

// 节点名唯一化：同一运营商+数据中心下有多个优选 IP 时名称会完全相同，
// 而 mihomo 遇到重复的 proxy name 会拒绝加载整份配置。
function dedupeNodeNames(links) {
    const used = new Map();
    return links.map(link => renameNode(link, oldName => {
        const base = oldName || '节点';
        const seq = (used.get(base) || 0) + 1;
        used.set(base, seq);
        return seq === 1 ? base : `${base}-${seq}`;
    }));
}

// 从解析的节点生成带优选 IP 的新节点
function generateLinksFromParsedNodes(parsedNodes, optimizedIPs, user, options = {}) {
    const links = [];
    const transportValue = normalizeTransport(options.transport);
    const xhttpMode = normalizeXhttpMode(options.xhttpMode);
    const requestedXhttpPadding = normalizeXhttpPadding(options.xhttpPadding);

    for (const node of parsedNodes) {
        // VMess 分享格式无法表达 xhttp，换下一个节点当模板
        if (transportValue === 'xhttp' && node.protocol === 'vmess') continue;

        // 使用第一个节点的 host/sni/path 作为模板
        const templateHost = node.host;
        const templateSni = node.sni;
        const templatePath = node.path;
        const templateUUID = user || node.uuid;
        const xhttpPadding = requestedXhttpPadding || node.xhttpPadding || '';

        for (const ipInfo of optimizedIPs) {
            const safeIP = formatLinkHost(ipInfo.ip);
            const port = ipInfo.port || 443;
            const ispName = ipInfo.isp || ipInfo.name || ipInfo.ip;
            const nodeName = `${ispName}-${port}`;

            const isTLS = CF_HTTPS_PORTS.includes(port);

            if (node.protocol === 'vless') {
                const params = buildNodeParams({ tls: isTLS, host: templateHost, path: templatePath, transportValue, xhttpMode, xhttpPadding });
                if (isTLS && templateSni) params.set('sni', templateSni);
                links.push(`vless://${templateUUID}@${safeIP}:${port}?${params.toString()}#${encodeURIComponent(nodeName)}`);
            } else if (node.protocol === 'trojan') {
                const params = buildNodeParams({ tls: isTLS, host: templateHost, path: templatePath, transportValue, xhttpMode, xhttpPadding, includeEncryption: false });
                if (isTLS && templateSni) params.set('sni', templateSni);
                links.push(`trojan://${templateUUID}@${safeIP}:${port}?${params.toString()}#${encodeURIComponent(nodeName + '-Trojan')}`);
            } else if (node.protocol === 'vmess') {
                const vmessConfig = {
                    v: "2",
                    ps: nodeName + '-VMess',
                    add: safeIP,
                    port: port.toString(),
                    id: templateUUID,
                    aid: "0",
                    scy: "auto",
                    net: transportValue,
                    type: "none",
                    host: templateHost,
                    path: templatePath,
                    tls: isTLS ? "tls" : "none"
                };
                if (isTLS) {
                    vmessConfig.sni = templateSni;
                    vmessConfig.fp = "chrome";
                    if (transportValue === 'xhttp') {
                        vmessConfig.alpn = XHTTP_DEFAULT_ALPN;
                    }
                }
                applyTransportConfig(vmessConfig, transportValue, xhttpMode);
                if (transportValue === 'xhttp' && xhttpPadding) {
                    vmessConfig.extra = { xPaddingBytes: xhttpPadding };
                }
                const jsonStr = JSON.stringify(vmessConfig);
                const vmessBase64 = btoa(encodeURIComponent(jsonStr).replace(/%([0-9A-F]{2})/g,
                    function toSolidBytes(match, p1) {
                        return String.fromCharCode('0x' + p1);
                    }));
                links.push(`vmess://${vmessBase64}`);
            }
        }

        // 只使用第一个节点作为模板（通常 vless/vmess/trojan 共用相同的 host/path）
        break;
    }

    return links;
}

// 生成VLESS链接
function generateLinksFromSource(list, user, workerDomain, disableNonTLS = false, customPath = '/', options = {}) {
    const links = [];
    const wsPath = customPath || '/';
    const proto = 'vless';
    const transportValue = normalizeTransport(options.transport);
    const defaultHttpsPorts = [443];
    const defaultHttpPorts = (disableNonTLS || transportValue === 'xhttp') ? [] : [80];
    const xhttpMode = normalizeXhttpMode(options.xhttpMode);
    const xhttpPadding = normalizeXhttpPadding(options.xhttpPadding);

    list.forEach(item => {
        let nodeNameBase = item.isp ? item.isp.replace(/\s/g, '_') : (item.name || item.domain || item.ip);
        if (item.colo && item.colo.trim()) {
            nodeNameBase = `${nodeNameBase}-${item.colo.trim()}`;
        }
        const safeIP = formatLinkHost(item.ip);

        let portsToGenerate = [];

        if (item.port) {
            const port = item.port;
            if (CF_HTTPS_PORTS.includes(port)) {
                portsToGenerate.push({ port: port, tls: true });
            } else if (CF_HTTP_PORTS.includes(port)) {
                if (!disableNonTLS && transportValue !== 'xhttp') {
                    portsToGenerate.push({ port: port, tls: false });
                }
            } else {
                portsToGenerate.push({ port: port, tls: true });
            }
        } else {
            defaultHttpsPorts.forEach(port => {
                portsToGenerate.push({ port: port, tls: true });
            });
            defaultHttpPorts.forEach(port => {
                portsToGenerate.push({ port: port, tls: false });
            });
        }

        portsToGenerate.forEach(({ port, tls }) => {
            if (tls) {
                const wsNodeName = `${nodeNameBase}-${port}-${transportValue.toUpperCase()}-TLS`;
                const wsParams = buildNodeParams({ tls: true, host: workerDomain, path: wsPath, transportValue, xhttpMode, xhttpPadding });
                links.push(`${proto}://${user}@${safeIP}:${port}?${wsParams.toString()}#${encodeURIComponent(wsNodeName)}`);
            } else {
                const wsNodeName = `${nodeNameBase}-${port}-${transportValue.toUpperCase()}`;
                const wsParams = buildNodeParams({ tls: false, host: workerDomain, path: wsPath, transportValue, xhttpMode, xhttpPadding });
                links.push(`${proto}://${user}@${safeIP}:${port}?${wsParams.toString()}#${encodeURIComponent(wsNodeName)}`);
            }
        });
    });
    return links;
}

// 生成Trojan链接
function generateTrojanLinksFromSource(list, user, workerDomain, disableNonTLS = false, customPath = '/', options = {}) {
    const links = [];
    const wsPath = customPath || '/';
    const password = user;  // Trojan使用UUID作为密码
    const transportValue = normalizeTransport(options.transport);
    const defaultHttpsPorts = [443];
    const defaultHttpPorts = (disableNonTLS || transportValue === 'xhttp') ? [] : [80];
    const xhttpMode = normalizeXhttpMode(options.xhttpMode);
    const xhttpPadding = normalizeXhttpPadding(options.xhttpPadding);

    list.forEach(item => {
        let nodeNameBase = item.isp ? item.isp.replace(/\s/g, '_') : (item.name || item.domain || item.ip);
        if (item.colo && item.colo.trim()) {
            nodeNameBase = `${nodeNameBase}-${item.colo.trim()}`;
        }
        const safeIP = formatLinkHost(item.ip);

        let portsToGenerate = [];

        if (item.port) {
            const port = item.port;
            if (CF_HTTPS_PORTS.includes(port)) {
                portsToGenerate.push({ port: port, tls: true });
            } else if (CF_HTTP_PORTS.includes(port)) {
                if (!disableNonTLS && transportValue !== 'xhttp') {
                    portsToGenerate.push({ port: port, tls: false });
                }
            } else {
                portsToGenerate.push({ port: port, tls: true });
            }
        } else {
            defaultHttpsPorts.forEach(port => {
                portsToGenerate.push({ port: port, tls: true });
            });
            defaultHttpPorts.forEach(port => {
                portsToGenerate.push({ port: port, tls: false });
            });
        }

        portsToGenerate.forEach(({ port, tls }) => {
            if (tls) {
                const wsNodeName = `${nodeNameBase}-${port}-Trojan-${transportValue.toUpperCase()}-TLS`;
                const wsParams = buildNodeParams({ tls: true, host: workerDomain, path: wsPath, transportValue, xhttpMode, xhttpPadding, includeEncryption: false });
                links.push(`trojan://${password}@${safeIP}:${port}?${wsParams.toString()}#${encodeURIComponent(wsNodeName)}`);
            } else {
                const wsNodeName = `${nodeNameBase}-${port}-Trojan-${transportValue.toUpperCase()}`;
                const wsParams = buildNodeParams({ tls: false, host: workerDomain, path: wsPath, transportValue, xhttpMode, xhttpPadding, includeEncryption: false });
                links.push(`trojan://${password}@${safeIP}:${port}?${wsParams.toString()}#${encodeURIComponent(wsNodeName)}`);
            }
        });
    });
    return links;
}

// 生成VMess链接 (已修复中文名导致1101报错的问题)
function generateVMessLinksFromSource(list, user, workerDomain, disableNonTLS = false, customPath = '/', options = {}) {
    const links = [];
    const wsPath = customPath || '/';
    const transportValue = normalizeTransport(options.transport);
    const defaultHttpsPorts = [443];
    const defaultHttpPorts = (disableNonTLS || transportValue === 'xhttp') ? [] : [80];
    const xhttpMode = normalizeXhttpMode(options.xhttpMode);
    const xhttpPadding = normalizeXhttpPadding(options.xhttpPadding);

    list.forEach(item => {
        let nodeNameBase = item.isp ? item.isp.replace(/\s/g, '_') : (item.name || item.domain || item.ip);
        if (item.colo && item.colo.trim()) {
            nodeNameBase = `${nodeNameBase}-${item.colo.trim()}`;
        }
        const safeIP = formatLinkHost(item.ip);

        let portsToGenerate = [];

        if (item.port) {
            const port = item.port;
            if (CF_HTTPS_PORTS.includes(port)) {
                portsToGenerate.push({ port: port, tls: true });
            } else if (CF_HTTP_PORTS.includes(port)) {
                if (!disableNonTLS && transportValue !== 'xhttp') {
                    portsToGenerate.push({ port: port, tls: false });
                }
            } else {
                portsToGenerate.push({ port: port, tls: true });
            }
        } else {
            defaultHttpsPorts.forEach(port => {
                portsToGenerate.push({ port: port, tls: true });
            });
            defaultHttpPorts.forEach(port => {
                portsToGenerate.push({ port: port, tls: false });
            });
        }

        portsToGenerate.forEach(({ port, tls }) => {
            const vmessConfig = {
                v: "2",
                ps: tls ? `${nodeNameBase}-${port}-VMess-${transportValue.toUpperCase()}-TLS` : `${nodeNameBase}-${port}-VMess-${transportValue.toUpperCase()}`,
                add: safeIP,
                port: port.toString(),
                id: user,
                aid: "0",
                scy: "auto",
                net: transportValue,
                type: "none",
                host: workerDomain,
                path: wsPath,
                tls: tls ? "tls" : "none"
            };
            if (tls) {
                vmessConfig.sni = workerDomain;
                vmessConfig.fp = "chrome";
                if (transportValue === 'xhttp') {
                    vmessConfig.alpn = XHTTP_DEFAULT_ALPN;
                }
            }
            applyTransportConfig(vmessConfig, transportValue, xhttpMode);
            if (transportValue === 'xhttp' && xhttpPadding) {
                vmessConfig.extra = { xPaddingBytes: xhttpPadding };
            }

            // 核心修复：处理中文编码，防止 btoa 报错
            const jsonStr = JSON.stringify(vmessConfig);
            const vmessBase64 = btoa(encodeURIComponent(jsonStr).replace(/%([0-9A-F]{2})/g,
                function toSolidBytes(match, p1) {
                    return String.fromCharCode('0x' + p1);
                }));

            links.push(`vmess://${vmessBase64}`);
        });
    });
    return links;
}

// 生成订阅内容
async function handleSubscriptionRequest(request, user, customDomain, piu, ipv4Enabled, ipv6Enabled, ispMobile, ispUnicom, ispTelecom, evEnabled, etEnabled, vmEnabled, disableNonTLS, customPath, customPreferredDomainsList = [], requestConfig = {}) {
    const url = new URL(request.url);
    const finalLinks = [];
    const workerDomain = url.hostname;  // workerDomain始终是请求的hostname
    let nodeDomain = customDomain || url.hostname;  // 用户输入的域名用于生成节点时的host/sni
    const target = url.searchParams.get('target') || 'base64';
    let wsPath = customPath || '/';
    const epdEnabled = requestConfig.epdEnabled !== false;
    const epiEnabled = requestConfig.epiEnabled !== false;
    const egiEnabled = requestConfig.egiEnabled !== false;
    const nativeEnabled = requestConfig.nativeEnabled !== false;
    const linkOptions = {
        transport: normalizeTransport(requestConfig.transport),
        xhttpMode: normalizeXhttpMode(requestConfig.xhttpMode),
        xhttpPadding: normalizeXhttpPadding(requestConfig.xhttpPadding)
    };
    let dynamicIPListCache = null;

    async function getDynamicIPList() {
        if (dynamicIPListCache === null) {
            dynamicIPListCache = await fetchDynamicIPs(ipv4Enabled, ipv6Enabled, ispMobile, ispUnicom, ispTelecom);
        }
        return dynamicIPListCache;
    }

    // 先尝试解析 piu 中的 Base64 订阅，提取正确的域名和路径
    let parsedSubscriptionNodes = null;
    if (piu && piu.toLowerCase().startsWith('https://') && egiEnabled) {
        try {
            const parsedNodes = await parseBase64Subscription(piu);
            if (parsedNodes && parsedNodes.length > 0) {
                parsedSubscriptionNodes = parsedNodes;
                // 从订阅中提取正确的 host 和 path
                const firstNode = parsedNodes[0];
                if (firstNode.host) {
                    nodeDomain = firstNode.host;  // 使用订阅中的 Argo 隧道域名
                    console.log(`从订阅中提取域名: ${nodeDomain}`);
                }
                if (firstNode.path && firstNode.path !== '/') {
                    wsPath = firstNode.path;  // 使用订阅中的正确路径
                    console.log(`从订阅中提取路径: ${wsPath}`);
                }
            }
        } catch (error) {
            console.error('预解析订阅失败:', error);
        }
    }

    // VMess 的 base64 JSON 分享格式里没有 xhttp 的标准字段，Xray 的 XHTTP 分享标准
    // 只覆盖 vless:// / trojan:// 的 URL query 形式，mihomo 也仅对 VLESS 开放 xhttp。
    const vmessUsable = vmEnabled && linkOptions.transport !== 'xhttp';

    async function addNodesFromList(list) {
        // 确保至少有一个协议被启用
        const hasProtocol = evEnabled || etEnabled || vmessUsable;
        const useVL = hasProtocol ? evEnabled : true;  // 如果没有可用协议，默认使用VLESS

        if (useVL) {
            finalLinks.push(...generateLinksFromSource(list, user, nodeDomain, disableNonTLS, wsPath, linkOptions));
        }
        if (etEnabled) {
            finalLinks.push(...generateTrojanLinksFromSource(list, user, nodeDomain, disableNonTLS, wsPath, linkOptions));
        }
        if (vmessUsable) {
            finalLinks.push(...generateVMessLinksFromSource(list, user, nodeDomain, disableNonTLS, wsPath, linkOptions));
        }
    }

    // 原生地址
    if (nativeEnabled) {
        const nativeList = [{ ip: workerDomain, isp: '原生地址' }];
        await addNodesFromList(nativeList);
    }

    // 优选域名（内置 + 自定义）
    if (epdEnabled) {
        const allDomains = [...directDomains];
        // 合并用户自定义优选域名
        if (customPreferredDomainsList && customPreferredDomainsList.length > 0) {
            customPreferredDomainsList.forEach(d => {
                // 避免与内置域名重复
                if (!allDomains.some(existing => existing.domain === d)) {
                    allDomains.push({ name: `自定义-${d}`, domain: d });
                }
            });
        }
        const domainList = allDomains.map(d => ({ ip: d.domain, isp: d.name || d.domain }));
        await addNodesFromList(domainList);
    }

    // 优选IP
    if (epiEnabled) {
        try {
            const dynamicIPList = await getDynamicIPList();
            if (dynamicIPList.length > 0) {
                await addNodesFromList(dynamicIPList);
            }
        } catch (error) {
            console.error('获取动态IP失败:', error);
        }
    }

    // GitHub优选 / 优选API / Base64订阅
    if (egiEnabled) {
        try {
            // 检查是否是优选API URL（以https://开头）
            if (piu && piu.toLowerCase().startsWith('https://')) {
                // 首先尝试解析为 Base64 订阅（nodejs-argo 格式）
                const parsedNodes = parsedSubscriptionNodes || await parseBase64Subscription(piu);

                if (parsedNodes && parsedNodes.length > 0) {
                    // 成功解析为代理节点订阅，获取优选 IP 列表并重新生成节点
                    console.log(`成功解析 ${parsedNodes.length} 个节点，正在获取优选 IP...`);

                    // 获取优选 IP 列表
                    let optimizedIPs = [];

                    // 从 wetest 获取动态 IP
                    const wetestIPs = await getDynamicIPList();
                    if (wetestIPs.length > 0) {
                        optimizedIPs.push(...wetestIPs);
                    }

                    // 如果优选 IP 不足，添加默认优选域名
                    if (optimizedIPs.length < 5) {
                        const defaultDomains = [
                            { ip: 'cf.090227.xyz', isp: 'CF优选1' },
                            { ip: 'cfip.1323123.xyz', isp: 'CF优选2' },
                            { ip: 'cf.877771.xyz', isp: 'CF优选3' }
                        ];
                        optimizedIPs.push(...defaultDomains);
                    }

                    // 使用解析的节点模板和优选 IP 生成新节点
                    const newLinks = generateLinksFromParsedNodes(parsedNodes, optimizedIPs, user, linkOptions);
                    finalLinks.push(...newLinks);

                    console.log(`生成了 ${newLinks.length} 个优选节点`);
                } else {
                    // 不是 Base64 订阅，按原有逻辑处理优选 API
                    const 优选API的IP = await 请求优选API([piu]);
                    if (优选API的IP && 优选API的IP.length > 0) {
                        // 解析IP字符串格式：IP:端口#备注
                        const IP列表 = 优选API的IP.map(原始地址 => parseOptimizedAddress(原始地址)).filter(item => item !== null);

                        if (IP列表.length > 0) {
                            await addNodesFromList(IP列表);
                        }
                    }
                }
            } else if (piu && piu.includes('\n')) {
                // 支持多行文本，包含混合格式（优选API URL + IP列表）
                const 完整优选列表 = await 整理成数组(piu);
                const 优选API = [], 优选IP = [], 其他节点 = [];

                for (const 元素 of 完整优选列表) {
                    if (元素.toLowerCase().startsWith('https://')) {
                        优选API.push(元素);
                    } else if (元素.toLowerCase().includes('://')) {
                        其他节点.push(元素);
                    } else {
                        优选IP.push(元素);
                    }
                }

                // 从优选API获取IP
                if (优选API.length > 0) {
                    const 优选API的IP = await 请求优选API(优选API);
                    优选IP.push(...优选API的IP);
                }

                // 解析所有IP并生成节点
                if (优选IP.length > 0) {
                    const IP列表 = 优选IP.map(原始地址 => parseOptimizedAddress(原始地址)).filter(item => item !== null);

                    if (IP列表.length > 0) {
                        await addNodesFromList(IP列表);
                    }
                }
            } else {
                // 原有的GitHub优选逻辑（单URL）
                const newIPList = await fetchAndParseNewIPs(piu);
                if (newIPList.length > 0) {
                    await addNodesFromList(newIPList);
                }
            }
        } catch (error) {
            console.error('获取优选IP失败:', error);
        }
    }

    // 节点去重：同一 协议+地址+端口+传输 只保留首个（多数据源常产出重复节点）
    {
        const seen = new Set();
        const deduped = [];
        for (const link of finalLinks) {
            const node = parseNodeLink(link);
            const key = node ? `${node.protocol}|${node.server}|${node.port}|${node.type}` : link;
            if (seen.has(key)) continue;
            seen.add(key);
            deduped.push(link);
        }
        finalLinks.length = 0;
        finalLinks.push(...deduped);
    }

    // 名称唯一化必须在去重之后、加前缀之前，否则序号会跟着被删的节点跳号
    {
        const renamed = dedupeNodeNames(finalLinks);
        finalLinks.length = 0;
        finalLinks.push(...renamed);
    }

    // 节点名前缀（name 参数）：便于在客户端里按订阅分组
    const namePrefix = (requestConfig.namePrefix || '').trim();
    if (namePrefix) {
        for (let i = 0; i < finalLinks.length; i++) {
            finalLinks[i] = applyNamePrefix(finalLinks[i], namePrefix);
        }
    }

    // 节点数量上限（limit 参数）：0 或未指定表示不限制
    const maxNodes = Number(requestConfig.maxNodes) || 0;
    if (maxNodes > 0 && finalLinks.length > maxNodes) {
        finalLinks.length = maxNodes;
    }

    if (finalLinks.length === 0) {
        const errorRemark = "所有节点获取失败";
        const errorLink = `vless://00000000-0000-0000-0000-000000000000@127.0.0.1:80?encryption=none&security=none&type=ws&host=error.com&path=%2F#${encodeURIComponent(errorRemark)}`;
        finalLinks.push(errorLink);
    }

    let subscriptionContent;
    let contentType = 'text/plain; charset=utf-8';

    switch (target.toLowerCase()) {
        case 'clash':
        case 'clashr':
            subscriptionContent = generateClashConfig(finalLinks);
            contentType = 'text/yaml; charset=utf-8';
            break;
        case 'surge':
        case 'surge2':
        case 'surge3':
        case 'surge4':
            subscriptionContent = generateSurgeConfig(finalLinks);
            break;
        case 'quantumult':
        case 'quanx':
            subscriptionContent = generateQuantumultConfig(finalLinks);
            break;
        default:
            subscriptionContent = btoa(finalLinks.join('\n'));
    }

    return new Response(subscriptionContent, {
        headers: {
            'Content-Type': contentType,
            'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
            // 客户端（Clash/v2rayN 等）识别的订阅元信息：显示名称与自动更新间隔
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(namePrefix || 'EdgeAtlas')}`,
            'Profile-Update-Interval': '24',
            'X-Node-Count': String(finalLinks.length),
        },
    });
}

// 生成Clash配置（简化版，返回YAML格式）
function generateClashConfig(links) {
    let yaml = 'port: 7890\n';
    yaml += 'socks-port: 7891\n';
    yaml += 'allow-lan: false\n';
    yaml += 'mode: rule\n';
    yaml += 'log-level: info\n\n';
    yaml += 'proxies:\n';

    const proxyNames = [];
    links.forEach((link, index) => {
        const proxy = parseGeneratedProxyLink(link);
        if (!proxy) return;
        // mihomo/Clash.Meta 仅 VLESS 支持 xhttp 传输，VMess/Trojan 的 xhttp 节点会加载失败，直接跳过
        if (proxy.type === 'xhttp' && proxy.protocol !== 'vless') return;
        const name = proxy.name || `节点${index + 1}`;
        proxyNames.push(name);
        const tls = proxy.security === 'tls';
        const network = proxy.type === 'xhttp' ? 'xhttp' : 'ws';

        yaml += `  - name: ${yamlQuote(name)}\n`;
        yaml += `    type: ${proxy.protocol}\n`;
        yaml += `    server: ${yamlQuote(proxy.server)}\n`;
        yaml += `    port: ${proxy.port || 443}\n`;
        // mihomo 默认不代理 UDP，不开这项时 DNS / QUIC / 游戏流量会绕过节点
        yaml += `    udp: true\n`;
        if (proxy.protocol === 'trojan') {
            yaml += `    password: ${yamlQuote(proxy.uuid)}\n`;
        } else {
            yaml += `    uuid: ${yamlQuote(proxy.uuid)}\n`;
            if (proxy.protocol === 'vmess') {
                yaml += `    alterId: ${proxy.aid || 0}\n`;
                yaml += `    cipher: auto\n`;
            }
        }
        yaml += `    tls: ${tls}\n`;
        if (tls && proxy.sni) {
            yaml += `    servername: ${yamlQuote(proxy.sni)}\n`;
        }
        if (tls && proxy.alpn) {
            const alpnList = String(proxy.alpn).split(',').map(item => item.trim()).filter(Boolean);
            if (alpnList.length > 0) {
                yaml += `    alpn: [${alpnList.map(item => yamlQuote(item)).join(', ')}]\n`;
            }
        }
        if (tls && proxy.fp) {
            yaml += `    client-fingerprint: ${yamlQuote(proxy.fp)}\n`;
        }
        yaml += `    network: ${network}\n`;
        if (network === 'xhttp') {
            yaml += `    xhttp-opts:\n`;
            yaml += `      path: ${yamlQuote(proxy.path)}\n`;
            yaml += `      host: ${yamlQuote(proxy.host)}\n`;
            yaml += `      mode: ${yamlQuote(proxy.mode)}\n`;
            if (proxy.xhttpPadding) {
                // 补全 Clash Meta/Mihomo 的 XHTTP 填充混淆配置
                yaml += `      x-padding-bytes: ${yamlQuote(proxy.xhttpPadding)}\n`;
            }
        } else {
            yaml += `    ws-opts:\n`;
            yaml += `      path: ${yamlQuote(proxy.path)}\n`;
            yaml += `      headers:\n`;
            yaml += `        Host: ${yamlQuote(proxy.host)}\n`;
        }
    });

    yaml += '\nproxy-groups:\n';
    yaml += '  - name: PROXY\n';
    yaml += '    type: select\n';
    yaml += `    proxies: [${proxyNames.map(n => yamlQuote(n)).join(', ')}]\n`;
    yaml += '\nrules:\n';
    yaml += '  - DOMAIN-SUFFIX,local,DIRECT\n';
    yaml += '  - IP-CIDR,127.0.0.0/8,DIRECT\n';
    yaml += '  - GEOIP,CN,DIRECT\n';
    yaml += '  - MATCH,PROXY\n';

    return yaml;
}

// 生成Surge配置
function generateSurgeConfig(links) {
    let config = '[Proxy]\n';
    const proxyNames = [];
    links.forEach((link, index) => {
        const proxy = parseGeneratedProxyLink(link);
        if (!proxy) return;
        // Surge 不支持 xhttp 传输，跳过以免生成无法使用的节点
        if (proxy.type === 'xhttp') return;
        const name = proxy.name || `节点${index + 1}`;
        proxyNames.push(name);
        const tls = proxy.security === 'tls';
        const credentialKey = proxy.protocol === 'trojan' ? 'password' : 'username';
        config += `${name} = ${proxy.protocol}, ${proxy.server}, ${proxy.port || 443}, ${credentialKey}=${proxy.uuid}, tls=${tls}, ws=true, ws-path=${proxy.path}, ws-headers=Host:${proxy.host}`;
        if (proxy.sni) config += `, sni=${proxy.sni}`;
        config += '\n';
    });
    config += '\n[Proxy Group]\nPROXY = select, ' + proxyNames.join(', ') + '\n';
    return config;
}

// 生成Quantumult配置
function generateQuantumultConfig(links) {
    return btoa(links.join('\n'));
}

function generateHomePageV2(scuValue) {
    const scu = scuValue || 'https://url.v1.mk/sub';
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<title>EDGE ATLAS · 节点优选工坊</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300;0,9..144,400;0,9..144,600;1,9..144,300;1,9..144,400;1,9..144,600&family=JetBrains+Mono:wght@400;500;700&family=Noto+Serif+SC:wght@400;500;600;900&family=Noto+Sans+SC:wght@400;500;700&display=swap" rel="stylesheet">
<style>
:root {
    --paper: #0e0d0a;
    --paper-raise: #14120e;
    --ink: #ece5d8;
    --ink-dim: #a79e8c;
    --ink-faint: #6b6455;
    --line: rgba(236, 229, 216, 0.16);
    --line-soft: rgba(236, 229, 216, 0.07);
    --gold: #c9a869;
    --gold-bright: #e9d3a2;
    --gold-wash: rgba(201, 168, 105, 0.10);
    --gold-wash-2: rgba(201, 168, 105, 0.22);
    --ember: rgba(140, 80, 40, 0.16);
    --moss: rgba(90, 110, 70, 0.13);
    --grain-opacity: 0.05;
    --serif: 'Fraunces', 'Noto Serif SC', 'Songti SC', serif;
    --sans: 'Noto Sans SC', -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
    --mono: 'JetBrains Mono', ui-monospace, 'SFMono-Regular', Consolas, monospace;
}
:root[data-theme="light"] {
    --paper: #f1ebdd;
    --paper-raise: #eae1cf;
    --ink: #221c11;
    --ink-dim: #5f5748;
    --ink-faint: #948a76;
    --line: rgba(33, 27, 16, 0.24);
    --line-soft: rgba(33, 27, 16, 0.09);
    --gold: #906d2c;
    --gold-bright: #6d5122;
    --gold-wash: rgba(144, 109, 44, 0.10);
    --gold-wash-2: rgba(144, 109, 44, 0.20);
    --ember: rgba(190, 120, 60, 0.11);
    --moss: rgba(110, 130, 80, 0.11);
    --grain-opacity: 0.038;
}
* { margin: 0; padding: 0; box-sizing: border-box; }
html { color-scheme: dark; scroll-behavior: smooth; }
html[data-theme="light"] { color-scheme: light; }
::selection { background: var(--gold); color: var(--paper); }
body {
    font-family: var(--sans);
    background: var(--paper);
    color: var(--ink);
    min-height: 100vh;
    overflow-x: hidden;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
    transition: background 0.5s ease, color 0.5s ease;
}
/* 氛围层 */
.ambient {
    position: fixed; inset: 0; z-index: 0; pointer-events: none;
    background:
        radial-gradient(52% 40% at 84% -8%, var(--ember) 0%, transparent 70%),
        radial-gradient(42% 34% at -10% 44%, var(--moss) 0%, transparent 70%),
        radial-gradient(48% 42% at 90% 106%, var(--gold-wash) 0%, transparent 68%);
    animation: breathe 26s ease-in-out infinite alternate;
}
@keyframes breathe { from { opacity: 0.72; transform: scale(1); } to { opacity: 1; transform: scale(1.05); } }
.grain {
    position: fixed; inset: -60%; z-index: 1; pointer-events: none;
    opacity: var(--grain-opacity);
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 300'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    animation: grainShift 0.85s steps(4) infinite;
}
@keyframes grainShift {
    0% { transform: translate(0,0); } 25% { transform: translate(-1.2%,0.8%); }
    50% { transform: translate(0.9%,-1.1%); } 75% { transform: translate(-0.6%,-0.7%); } 100% { transform: translate(0,0); }
}
/* 顶栏 */
.masthead {
    position: relative; z-index: 5; display: flex; align-items: center; justify-content: space-between;
    max-width: 1240px; margin: 0 auto; padding: 26px 48px 22px; border-bottom: 1px solid var(--line-soft);
}
.masthead .slug { font-family: var(--mono); font-size: 0.64rem; letter-spacing: 0.3em; color: var(--ink-faint); text-transform: uppercase; }
.masthead .mark { font-family: var(--serif); font-style: italic; font-weight: 400; font-size: 1.05rem; letter-spacing: 0.08em; color: var(--ink); }
.masthead .mark b { color: var(--gold); font-style: normal; font-weight: 600; }
.theme-btn {
    width: 40px; height: 40px; border-radius: 50%; border: 1px solid var(--line); background: transparent;
    color: var(--ink-dim); font-family: var(--serif); font-size: 0.92rem; cursor: pointer; line-height: 1;
    transition: all 0.35s ease;
}
.theme-btn:hover { border-color: var(--gold); color: var(--gold); transform: rotate(32deg); }
.theme-btn .sun { display: none; } .theme-btn .moon { display: inline; }
:root[data-theme="light"] .theme-btn .sun { display: inline; }
:root[data-theme="light"] .theme-btn .moon { display: none; }
main { position: relative; z-index: 4; max-width: 1240px; margin: 0 auto; padding: 0 48px 120px; }
/* Hero */
.hero { position: relative; padding: 84px 0 70px; }
.hero .watermark {
    position: absolute; right: -2%; top: 4%; font-family: var(--serif); font-style: italic; font-weight: 300;
    font-size: clamp(7rem, 20vw, 16rem); line-height: 0.8; color: transparent;
    -webkit-text-stroke: 1px var(--line-soft); pointer-events: none; user-select: none; letter-spacing: -0.02em;
}
.hero .eyebrow {
    display: flex; align-items: center; gap: 14px; font-family: var(--mono); font-size: 0.66rem;
    letter-spacing: 0.4em; text-transform: uppercase; color: var(--gold); margin-bottom: 32px;
}
.hero .eyebrow::before { content: ''; width: 44px; height: 1px; background: var(--gold); }
.hero h1 { font-family: var(--serif); font-weight: 300; font-size: clamp(2.2rem, 8vw, 6rem); line-height: 1.05; letter-spacing: 0.01em; color: var(--ink); }
/* 中文没有斜体字形，合成斜体会把字形整体切变、和相邻正体挤在一起；
   拉丁字符不受影响，仍走 Fraunces 自带的 italic */
.hero h1 em { font-style: italic; font-synthesis: weight; font-weight: 600; color: var(--gold); }
.hero h1 .rule-inline { display: inline-block; vertical-align: 0.2em; width: clamp(60px, 9vw, 140px); height: 1px; background: var(--line); margin: 0 0.16em; }
.hero .lede { max-width: 520px; margin-top: 34px; font-size: 0.95rem; line-height: 2.05; color: var(--ink-dim); }
.hero .lede b { color: var(--ink); font-weight: 500; }
.hero .hero-foot {
    display: flex; align-items: center; gap: 20px; margin-top: 46px; flex-wrap: wrap;
    font-family: var(--mono); font-size: 0.62rem; letter-spacing: 0.22em; color: var(--ink-faint); text-transform: uppercase;
}
.hero .hero-foot .dot { color: var(--gold); }
/* 双栏 */
.layout { display: flex; gap: 76px; align-items: flex-start; }
.chapters { flex: 1; min-width: 0; }
.folio { width: 332px; flex-shrink: 0; position: sticky; top: 32px; }
/* 章节 */
.chapter { padding: 56px 0 8px; }
.chapter + .chapter { border-top: 1px solid var(--line-soft); margin-top: 46px; }
.chapter-head { display: flex; align-items: baseline; gap: 20px; margin-bottom: 38px; }
.chapter-head .no { font-family: var(--serif); font-style: italic; font-weight: 300; font-size: 2.6rem; color: var(--gold); line-height: 1; }
.chapter-head .t { font-family: var(--serif); font-size: 1.5rem; font-weight: 600; letter-spacing: 0.05em; color: var(--ink); }
.chapter-head .en { font-family: var(--mono); font-size: 0.6rem; letter-spacing: 0.28em; text-transform: uppercase; color: var(--ink-faint); }
.chapter-head::after { content: ''; flex: 1; height: 1px; background: var(--line-soft); }
/* 表单 */
.field { margin-bottom: 34px; }
.field label { display: block; font-family: var(--mono); font-size: 0.64rem; letter-spacing: 0.26em; text-transform: uppercase; color: var(--ink-dim); margin-bottom: 6px; }
.field label .req { color: var(--gold); }
.input {
    width: 100%; background: transparent; border: 0; border-bottom: 1px solid var(--line);
    padding: 12px 2px; font-size: 1rem; color: var(--ink); font-family: var(--mono); font-weight: 400;
    border-radius: 0; transition: border-color 0.3s ease, box-shadow 0.3s ease;
}
textarea.input { font-size: 0.86rem; resize: vertical; line-height: 1.9; }
.input::placeholder { color: var(--ink-faint); }
.input:focus { outline: none; border-bottom-color: var(--gold); box-shadow: 0 1px 0 0 var(--gold); }
.field .hint { margin-top: 9px; font-size: 0.74rem; color: var(--ink-faint); line-height: 1.7; }
.field .hint i { font-style: normal; color: var(--gold); }
/* 协议票券 */
.proto-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 44px; }
.proto-card {
    position: relative; padding: 26px 22px 22px; border: 1px solid var(--line); background: transparent;
    cursor: pointer; user-select: none; overflow: hidden;
    transition: border-color 0.3s ease, background 0.3s ease, transform 0.3s ease;
}
.proto-card:hover { transform: translateY(-3px); border-color: var(--ink-dim); }
.proto-card::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--gold); transform: scaleY(0); transform-origin: top; transition: transform 0.35s cubic-bezier(0.16,1,0.3,1); }
.proto-card.active { border-color: var(--gold); background: var(--gold-wash); }
.proto-card.active::before { transform: scaleY(1); }
.proto-card .p-name { font-family: var(--serif); font-size: 1.28rem; font-weight: 600; letter-spacing: 0.03em; color: var(--ink); margin-bottom: 7px; }
.proto-card .p-sub { font-family: var(--mono); font-size: 0.58rem; letter-spacing: 0.2em; text-transform: uppercase; color: var(--ink-faint); }
.proto-card.active .p-sub { color: var(--gold); }
.proto-card .p-seal {
    position: absolute; top: 14px; right: 12px; width: 44px; height: 44px; border-radius: 50%;
    border: 1px solid var(--gold); color: var(--gold); display: flex; align-items: center; justify-content: center;
    font-size: 0.66rem; letter-spacing: 0.12em; font-weight: 500; transform: rotate(-14deg) scale(0.5); opacity: 0;
    transition: all 0.35s cubic-bezier(0.34,1.56,0.64,1);
}
.proto-card.active .p-seal { opacity: 0.92; transform: rotate(-14deg) scale(1); }
.proto-card.disabled { opacity: 0.32; cursor: not-allowed; }
.proto-card.disabled:hover { transform: none; border-color: var(--line); }
.proto-note { margin: -32px 0 40px; font-size: 0.74rem; color: var(--ink-faint); line-height: 1.7; display: none; }
.proto-note.show { display: block; }
.proto-note b { color: var(--gold); font-weight: 500; }
/* 传输分段 */
.seg { display: flex; flex-wrap: wrap; border-bottom: 1px solid var(--line); margin-bottom: 12px; }
.seg-opt { position: relative; padding: 14px 30px 16px 2px; margin-right: 34px; cursor: pointer; user-select: none; }
.seg-opt .s-name { font-family: var(--serif); font-size: 1.04rem; font-weight: 600; color: var(--ink-faint); transition: color 0.3s ease; }
.seg-opt .s-tag { display: block; margin-top: 4px; font-family: var(--mono); font-size: 0.56rem; letter-spacing: 0.22em; color: var(--ink-faint); text-transform: uppercase; opacity: 0.7; }
.seg-opt::after { content: ''; position: absolute; left: 0; right: 34px; bottom: -1px; height: 2px; background: var(--gold); transform: scaleX(0); transform-origin: left; transition: transform 0.4s cubic-bezier(0.16,1,0.3,1); }
.seg-opt.active .s-name { color: var(--gold); }
.seg-opt.active::after { transform: scaleX(1); }
.xhttp-panel { display: none; padding: 22px 0 4px; }
.xhttp-panel.open { display: block; animation: unfold 0.4s ease; }
@keyframes unfold { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
.select {
    width: 100%; background: transparent; border: 0; border-bottom: 1px solid var(--line); padding: 12px 2px;
    font-family: var(--mono); font-size: 0.88rem; color: var(--ink); cursor: pointer; appearance: none; border-radius: 0;
    background-image: linear-gradient(45deg, transparent 49%, var(--ink-dim) 50%, transparent 61%), linear-gradient(-45deg, transparent 49%, var(--ink-dim) 50%, transparent 61%);
    background-size: 7px 7px, 7px 7px; background-position: calc(100% - 13px) 55%, calc(100% - 8px) 55%; background-repeat: no-repeat;
    transition: border-color 0.3s ease;
}
.select:focus { outline: none; border-bottom-color: var(--gold); }
.select option { background: var(--paper-raise); color: var(--ink); }
/* 数据源开关 */
.source-row { display: flex; align-items: center; justify-content: space-between; padding: 22px 2px; border-bottom: 1px solid var(--line-soft); cursor: pointer; user-select: none; transition: padding 0.25s ease; }
.source-row:hover { padding-left: 10px; }
.source-row .s-title { font-family: var(--serif); font-size: 0.98rem; font-weight: 500; color: var(--ink); letter-spacing: 0.03em; }
.source-row .s-desc { margin-top: 5px; font-size: 0.73rem; color: var(--ink-faint); line-height: 1.6; }
.toggle { position: relative; flex-shrink: 0; width: 46px; height: 24px; border: 1px solid var(--line); border-radius: 12px; margin-left: 24px; transition: border-color 0.3s ease, background 0.3s ease; }
.toggle .knob { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: var(--ink-faint); transition: all 0.35s cubic-bezier(0.16,1,0.3,1); }
.toggle.on { border-color: var(--gold); background: var(--gold-wash); }
.toggle.on .knob { left: 25px; background: var(--gold); box-shadow: 0 0 10px var(--gold-wash-2); }
/* 折叠 */
.fold { border: 1px solid var(--line-soft); margin-top: 34px; }
.fold-head { display: flex; align-items: center; justify-content: space-between; padding: 18px 22px; cursor: pointer; user-select: none; transition: background 0.25s ease; }
.fold-head:hover { background: var(--line-soft); }
.fold-head .f-t { font-family: var(--mono); font-size: 0.68rem; letter-spacing: 0.24em; text-transform: uppercase; color: var(--ink-dim); }
.fold-head .f-arrow { width: 8px; height: 8px; border-right: 1px solid var(--ink-dim); border-bottom: 1px solid var(--ink-dim); transform: rotate(45deg); transition: transform 0.35s ease; }
.fold.open .fold-head .f-arrow { transform: rotate(-135deg); }
.fold-body { max-height: 0; overflow: hidden; transition: max-height 0.5s cubic-bezier(0.16,1,0.3,1); }
.fold.open .fold-body { max-height: 820px; }
.fold-inner { padding: 12px 22px 30px; border-top: 1px solid var(--line-soft); }
/* 药丸 */
.pill-row { display: flex; flex-wrap: wrap; gap: 10px; }
.pill { padding: 9px 20px; border: 1px solid var(--line); border-radius: 999px; font-family: var(--mono); font-size: 0.72rem; letter-spacing: 0.08em; color: var(--ink-dim); cursor: pointer; user-select: none; transition: all 0.25s ease; }
.pill:hover { border-color: var(--ink-dim); }
.pill.active { border-color: var(--gold); background: var(--gold); color: var(--paper); font-weight: 700; }
/* 客户端拼版 */
.client-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 1px; background: var(--line-soft); border: 1px solid var(--line-soft); }
.client-tile { background: var(--paper); padding: 24px 8px 20px; text-align: center; cursor: pointer; user-select: none; transition: background 0.3s ease; }
.client-tile:hover { background: var(--gold-wash); }
.client-tile .c-mono { font-family: var(--serif); font-style: italic; font-weight: 400; font-size: 1.5rem; color: var(--gold); line-height: 1; display: block; margin-bottom: 10px; transition: transform 0.3s ease; }
.client-tile:hover .c-mono { transform: translateY(-2px) scale(1.1); }
.client-tile .c-name { font-family: var(--mono); font-size: 0.58rem; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-dim); }
.client-tile.disabled { cursor: not-allowed; opacity: 0.3; }
.client-tile.disabled:hover { background: var(--paper); }
.client-tile.disabled:hover .c-mono { transform: none; }
.client-note { margin-top: 14px; font-size: 0.72rem; color: var(--ink-faint); line-height: 1.8; }
.client-note.xhttp-only { display: none; }
.client-note.xhttp-only.show { display: block; }
.client-note b { color: var(--gold); font-weight: 500; }
/* folio 侧栏 */
.folio-card { border: 1px solid var(--line); padding: 34px 30px 30px; background: var(--paper-raise); position: relative; }
.folio-card::after { content: ''; position: absolute; inset: 6px; border: 1px solid var(--line-soft); pointer-events: none; }
.seal-wrap { display: flex; justify-content: center; margin-bottom: 24px; }
.seal-svg { width: 118px; height: 118px; color: var(--gold); }
.seal-svg .ring { animation: sealSpin 48s linear infinite; transform-origin: 60px 60px; }
@keyframes sealSpin { to { transform: rotate(360deg); } }
.seal-svg text { fill: currentColor; font-family: var(--mono); }
.seal-svg .seal-char { font-family: var(--serif); font-weight: 600; }
.manifest { margin-bottom: 24px; }
.manifest-row { display: flex; justify-content: space-between; align-items: baseline; padding: 11px 2px; border-bottom: 1px solid var(--line-soft); }
.manifest-row .k { font-family: var(--mono); font-size: 0.6rem; letter-spacing: 0.22em; text-transform: uppercase; color: var(--ink-faint); }
.manifest-row .v { font-family: var(--mono); font-size: 0.74rem; color: var(--gold); letter-spacing: 0.04em; text-align: right; }
.btn-main {
    display: flex; align-items: center; justify-content: center; gap: 10px; width: 100%; padding: 17px;
    border: 1px solid var(--gold); background: var(--gold); color: var(--paper); font-family: var(--serif);
    font-size: 1rem; font-weight: 600; letter-spacing: 0.12em; cursor: pointer; position: relative; z-index: 1;
    transition: all 0.3s ease;
}
.btn-main .arr { font-family: var(--mono); transition: transform 0.3s ease; }
.btn-main:hover { background: transparent; color: var(--gold); }
.btn-main:hover .arr { transform: translateX(5px); }
.btn-main:active { transform: scale(0.985); }
.btn-ghost {
    display: block; width: 100%; margin-top: 12px; padding: 13px; border: 1px solid var(--line); background: transparent;
    color: var(--ink-dim); font-family: var(--mono); font-size: 0.7rem; letter-spacing: 0.2em; text-transform: uppercase;
    cursor: pointer; position: relative; z-index: 1; transition: all 0.3s ease;
}
.btn-ghost:hover { border-color: var(--ink-dim); color: var(--ink); }
.output-wrap { display: none; margin-top: 20px; position: relative; z-index: 1; }
.output-wrap.show { display: block; animation: unfold 0.4s ease; }
.output-box { border: 1px dashed var(--gold); padding: 14px 16px; font-family: var(--mono); font-size: 0.66rem; line-height: 1.75; color: var(--gold-bright); word-break: break-all; cursor: pointer; max-height: 128px; overflow-y: auto; transition: background 0.25s ease; }
.output-box:hover { background: var(--gold-wash); }
.output-tip { margin-top: 8px; text-align: center; font-family: var(--mono); font-size: 0.56rem; letter-spacing: 0.2em; color: var(--ink-faint); text-transform: uppercase; }
/* 页脚 */
footer { position: relative; z-index: 4; border-top: 1px solid var(--line-soft); max-width: 1240px; margin: 0 auto; padding: 30px 48px 42px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-family: var(--mono); font-size: 0.6rem; letter-spacing: 0.22em; text-transform: uppercase; color: var(--ink-faint); }
footer a { color: var(--gold); text-decoration: none; }
footer a:hover { text-decoration: underline; }
/* Toast */
.toast-zone { position: fixed; bottom: 34px; left: 50%; transform: translateX(-50%); z-index: 999; display: flex; flex-direction: column; align-items: center; gap: 8px; pointer-events: none; width: max-content; max-width: 90vw; }
.toast { display: flex; align-items: center; gap: 12px; background: var(--ink); color: var(--paper); border: 1px solid var(--gold); padding: 12px 24px; font-family: var(--mono); font-size: 0.72rem; letter-spacing: 0.06em; opacity: 0; transform: translateY(16px); transition: all 0.45s cubic-bezier(0.16,1,0.3,1); }
.toast.show { opacity: 1; transform: translateY(0); }
.toast .tic { color: var(--gold); font-weight: 700; }
/* 移动端 */
.mobile-bar { display: none; }
/* 平板及以下：双栏拆成单栏，但网格列数保持不变——这个宽度放得下 */
@media (max-width: 960px) {
    .masthead { padding: 20px 22px 16px; }
    main { padding: 0 22px 130px; }
    .hero { padding: 52px 0 44px; }
    .hero .watermark { display: none; }
    .layout { flex-direction: column; gap: 0; }
    .folio { position: static; width: 100%; order: 2; margin-top: 54px; }
    /* 单栏后卡片会被拉到整幅宽度，两端对齐的键值行中间会空出一大片 */
    .folio-card { max-width: 460px; margin: 0 auto; }
    .chapters { order: 1; width: 100%; }
    footer { padding: 26px 22px 118px; flex-direction: column; text-align: center; }
    .mobile-bar { display: block; position: fixed; left: 0; right: 0; bottom: 0; z-index: 90; padding: 12px 18px calc(12px + env(safe-area-inset-bottom)); background: var(--paper-raise); border-top: 1px solid var(--line); }
    .mobile-bar .btn-main { padding: 14px; }
    /* 底部固定栏会盖住提示，把 toast 抬到它上方 */
    .toast-zone { bottom: calc(96px + env(safe-area-inset-bottom)); }
}
/* 手机：单列网格，收紧章节间距，去掉挤不下的装饰件 */
@media (max-width: 640px) {
    .proto-grid { grid-template-columns: 1fr; gap: 12px; }
    .proto-note { margin: -28px 0 34px; }
    .client-grid { grid-template-columns: repeat(2, 1fr); }
    .chapter { padding: 40px 0 8px; }
    .chapter + .chapter { margin-top: 30px; }
    .chapter-head { gap: 14px; margin-bottom: 30px; }
    .chapter-head .no { font-size: 2.1rem; }
    .chapter-head .t { white-space: nowrap; }
    .chapter-head .en { display: none; }
    .hero h1 .rule-inline { display: none; }
    .hero .eyebrow { align-items: flex-start; letter-spacing: 0.3em; }
    .hero .eyebrow::before { flex-shrink: 0; margin-top: 0.62em; }
    .hero .hero-foot { gap: 12px; margin-top: 34px; }
    /* 顶栏三段在窄屏放不下，期刊号是纯装饰，先让位给品牌与主题开关 */
    .masthead .slug { display: none; }
    .masthead .mark { white-space: nowrap; }
    /* 两个传输层选项并排放不下，改成整行列表，选中下划线也跟着占满 */
    .seg { flex-direction: column; }
    .seg-opt { margin-right: 0; padding: 13px 0 15px; }
    .seg-opt + .seg-opt { border-top: 1px solid var(--line-soft); }
    .seg-opt::after { right: 0; }
}
::-webkit-scrollbar { width: 4px; height: 4px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--line); }
.reveal { opacity: 0; transform: translateY(22px); animation: rise 0.9s cubic-bezier(0.16,1,0.3,1) forwards; }
.d1 { animation-delay: 0.05s; } .d2 { animation-delay: 0.16s; } .d3 { animation-delay: 0.28s; }
.d4 { animation-delay: 0.4s; } .d5 { animation-delay: 0.52s; }
@keyframes rise { to { opacity: 1; transform: none; } }
/* 必须放在 .reveal 之后：同优先级下靠源码顺序覆盖，否则禁用动画会让整页停在 opacity:0 */
@media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation: none !important; transition: none !important; }
    .reveal { opacity: 1; transform: none; }
}
</style>
</head>
<body>
<div class="ambient"></div>
<div class="grain"></div>

<header class="masthead reveal d1">
    <span class="slug">Vol. 02 — Edge Network</span>
    <span class="mark"><b>EDGE</b> ATLAS</span>
    <button type="button" class="theme-btn" onclick="toggleTheme()" aria-label="切换明暗主题"><span class="moon">月</span><span class="sun">日</span></button>
</header>

<main>
    <section class="hero">
        <div class="watermark">Atlas</div>
        <p class="eyebrow reveal d1">Cloudflare · Optimal Routes · Subscription Atelier</p>
        <h1 class="reveal d2">为边缘网络<br>绘制一份<em>优选</em>航图<span class="rule-inline"></span></h1>
        <p class="lede reveal d3">这是一间栖身于 Cloudflare 边缘的<b>订阅工坊</b>。填入你的隧道域名与密钥，它会替你巡访优选域名、实时测速数据与社区源，装订成一份可直接导入客户端的<b>航行订阅</b>。</p>
        <div class="hero-foot reveal d4">
            <span>VLESS / TROJAN / VMESS</span><span class="dot">✦</span>
            <span>WS · XHTTP</span><span class="dot">✦</span>
            <span>CLASH · SURGE · SING-BOX</span>
        </div>
    </section>

    <div class="layout">
        <aside class="folio reveal d5">
            <div class="folio-card">
                <div class="seal-wrap">
                    <svg class="seal-svg" viewBox="0 0 120 120" aria-hidden="true">
                        <defs><path id="sealPath" d="M60,60 m-46,0 a46,46 0 1,1 92,0 a46,46 0 1,1 -92,0"/></defs>
                        <g class="ring"><text font-size="9" letter-spacing="2.9" opacity="0.85"><textPath href="#sealPath">EDGE ATLAS · CLOUDFLARE OPTIMAL ROUTES · EST · MMXXVI · </textPath></text></g>
                        <circle cx="60" cy="60" r="31" fill="none" stroke="currentColor" stroke-width="0.7" opacity="0.55"/>
                        <text x="60" y="70" text-anchor="middle" font-size="27" class="seal-char">优</text>
                    </svg>
                </div>
                <div class="manifest">
                    <div class="manifest-row"><span class="k">协议 Protocol</span><span class="v" id="mfProto">VLESS</span></div>
                    <div class="manifest-row"><span class="k">传输 Transport</span><span class="v" id="mfTransport">WEBSOCKET</span></div>
                    <div class="manifest-row"><span class="k">数据源 Sources</span><span class="v" id="mfSources">3 项启用</span></div>
                    <div class="manifest-row"><span class="k">加密 Cipher</span><span class="v" id="mfTLS">仅 TLS</span></div>
                </div>
                <button type="button" class="btn-main" onclick="generateDirectLink(true)">装订订阅 <span class="arr">→</span></button>
                <button type="button" class="btn-ghost" onclick="copyCurrentLink()">仅复制配置链接</button>
                <div class="output-wrap" id="outputWrapper">
                    <div class="output-box" id="clientSubscriptionUrl" onclick="copyGeneratedLinkText()"></div>
                    <div class="output-tip">Click to Copy · 点击即可复制</div>
                </div>
            </div>
        </aside>

        <div class="chapters">
            <section class="chapter reveal d3">
                <div class="chapter-head"><span class="no">01</span><span class="t">核心参数</span><span class="en">Essentials</span></div>
                <div class="field">
                    <label>隧道域名 Tunnel Domain <span class="req">*</span></label>
                    <input type="text" id="domain" class="input" placeholder="tunnel.example.com" autocomplete="off" spellcheck="false">
                    <div class="hint">已绑定 Cloudflare 隧道（如 Argo）的域名，将作为节点的 Host / SNI。</div>
                </div>
                <div class="field">
                    <label>UUID / 密钥 Credential <span class="req">*</span></label>
                    <input type="text" id="uuid" class="input" placeholder="00000000-0000-0000-0000-000000000000" autocomplete="off" spellcheck="false">
                    <div class="hint">须与你 VPS 侧代理服务的配置一致。</div>
                </div>
                <div class="field" style="margin-bottom: 6px;">
                    <label>传输路径 Path</label>
                    <input type="text" id="customPath" class="input" placeholder="/  （默认根路径，可选）" autocomplete="off" spellcheck="false">
                </div>
            </section>

            <section class="chapter reveal d4">
                <div class="chapter-head"><span class="no">02</span><span class="t">协议与传输</span><span class="en">Protocol &amp; Transport</span></div>
                <div class="proto-grid">
                    <div class="proto-card active" id="btnVL" onclick="toggleProtocol('switchVL','btnVL')">
                        <div class="p-name">VLESS</div><div class="p-sub">Lean · Fast</div><div class="p-seal">选</div>
                    </div>
                    <div class="proto-card" id="btnTJ" onclick="toggleProtocol('switchTJ','btnTJ')">
                        <div class="p-name">Trojan</div><div class="p-sub">Disguise</div><div class="p-seal">选</div>
                    </div>
                    <div class="proto-card" id="btnVM" onclick="toggleProtocol('switchVM','btnVM')">
                        <div class="p-name">VMess</div><div class="p-sub">Classic</div><div class="p-seal">选</div>
                    </div>
                </div>
                <p class="proto-note" id="protoNote"><b>XHTTP 下 VMess 不可用</b>：VMess 的分享链接是一段字段固定的 JSON，里面没有 xhttp 的位置，Xray 的 XHTTP 分享标准只覆盖 VLESS / Trojan 的 URL 形式。另外 mihomo 仅对 VLESS 开放 xhttp，导出 Clash 配置时 Trojan 节点会被略过，v2rayN 等 Xray 系客户端不受影响。</p>
                <div class="field"><label style="margin-bottom: 14px;">传输层 Transport Layer</label>
                    <div class="seg">
                        <div class="seg-opt active" id="transportWS" onclick="selectTransport('ws')">
                            <span class="s-name">WebSocket</span><span class="s-tag">Universal · WS</span>
                        </div>
                        <div class="seg-opt" id="transportXHTTP" onclick="selectTransport('xhttp')">
                            <span class="s-name">XHTTP</span><span class="s-tag">Xray-core · Advanced</span>
                        </div>
                    </div>
                    <div class="xhttp-panel" id="xhttpConfigArea">
                        <div class="field" style="margin-top: 20px;">
                            <label>运行模式 Mode</label>
                            <select id="xhttpMode" class="select">
                                <option value="stream-up">stream-up — 上行单条流式 POST，Cloudflare H2 推荐（默认）</option>
                                <option value="packet-up">packet-up — 上行分包，兼容性最好，连不通时改用它</option>
                                <option value="stream-one">stream-one — 单连接全双工，带 gRPC 头，CDN 可能限流</option>
                                <option value="auto">auto — 交给客户端判断，CF + TLS 下通常落到 stream-one</option>
                            </select>
                            <div class="hint"><i>stream-up</i> / <i>stream-one</i> 需要 h2 或 h3，Cloudflare 满足；线路异常时退回 <i>packet-up</i>，它在 HTTP/1.1 下也能跑。服务端必须已配置对应的 XHTTP inbound，且路径与上方一致——只在这里切传输层是不够的。</div>
                        </div>
                        <div class="field" style="margin-bottom: 4px;">
                            <label>混淆填充 Padding Bytes</label>
                            <input type="text" id="xhttpPadding" class="input" placeholder="例如 100-1000（可选）" autocomplete="off" spellcheck="false">
                        </div>
                    </div>
                </div>
            </section>

            <section class="chapter reveal d4">
                <div class="chapter-head"><span class="no">03</span><span class="t">优选数据源</span><span class="en">Route Sources</span></div>
                <div class="source-row" onclick="toggleSwitch('switchDomain')">
                    <div><div class="s-title">域名优选</div><div class="s-desc">巡访 WeTest / Argo 等动态优化域名</div></div>
                    <div class="toggle on" id="switchDomain"><div class="knob"></div></div>
                </div>
                <div class="source-row" onclick="toggleSwitch('switchIP')">
                    <div><div class="s-title">IP 优选</div><div class="s-desc">抓取可直连的 CDN 优选 IP 实时数据</div></div>
                    <div class="toggle on" id="switchIP"><div class="knob"></div></div>
                </div>
                <div class="source-row" onclick="toggleSwitch('switchGitHub')">
                    <div><div class="s-title">GitHub 独立源</div><div class="s-desc">使用订阅源或社区列表补充线路</div></div>
                    <div class="toggle on" id="switchGitHub"><div class="knob"></div></div>
                </div>
                <div class="source-row" onclick="toggleSwitch('switchTLS')">
                    <div><div class="s-title">仅保留 TLS</div><div class="s-desc">过滤非加密端口，只装订 TLS 安全节点</div></div>
                    <div class="toggle on" id="switchTLS"><div class="knob"></div></div>
                </div>

                <div class="fold" id="advancedAccordion">
                    <div class="fold-head" onclick="toggleAccordion()">
                        <span class="f-t">高级过滤与自定义 · Advanced</span><span class="f-arrow"></span>
                    </div>
                    <div class="fold-body">
                        <div class="fold-inner">
                            <div class="field" style="margin-top: 20px;">
                                <label>网络协议 IP Stack</label>
                                <div class="pill-row">
                                    <div class="pill active" onclick="toggleCheckPill(this,'ipv4Enabled')"><input type="checkbox" id="ipv4Enabled" checked style="display:none;">IPv4</div>
                                    <div class="pill active" onclick="toggleCheckPill(this,'ipv6Enabled')"><input type="checkbox" id="ipv6Enabled" checked style="display:none;">IPv6</div>
                                </div>
                            </div>
                            <div class="field">
                                <label>目标运营商 Carrier</label>
                                <div class="pill-row">
                                    <div class="pill active" onclick="toggleCheckPill(this,'ispMobile')"><input type="checkbox" id="ispMobile" checked style="display:none;">中国移动</div>
                                    <div class="pill active" onclick="toggleCheckPill(this,'ispUnicom')"><input type="checkbox" id="ispUnicom" checked style="display:none;">中国联通</div>
                                    <div class="pill active" onclick="toggleCheckPill(this,'ispTelecom')"><input type="checkbox" id="ispTelecom" checked style="display:none;">中国电信</div>
                                </div>
                            </div>
                            <div class="field">
                                <label>GitHub 源自定义 URL</label>
                                <input type="text" id="githubUrl" class="input" placeholder="留空使用默认源，或填入订阅 / 优选 API 地址" autocomplete="off" spellcheck="false">
                                <div class="hint">支持优选 IP 列表、<i>nodejs-argo / edgetunnel</i> 订阅地址等格式。</div>
                            </div>
                            <div class="field">
                                <label>自定义优选域名</label>
                                <textarea id="customDomains" class="input" rows="3" placeholder="多个域名用英文逗号或换行分隔（可选）"></textarea>
                            </div>
                            <div class="field">
                                <label>订阅命名前缀 Prefix</label>
                                <input type="text" id="namePrefix" class="input" placeholder="如 Atlas （可选，加在每个节点名前）" autocomplete="off" spellcheck="false" maxlength="32" oninput="updateManifest()">
                                <div class="hint">同时作为订阅文件名，便于在客户端里区分不同订阅。</div>
                            </div>
                            <div class="field" style="margin-bottom: 4px;">
                                <label>节点数量上限 Limit</label>
                                <input type="number" id="nodeLimit" class="input" placeholder="0 或留空 = 不限制" min="0" max="500" autocomplete="off" oninput="updateManifest()">
                                <div class="hint">节点过多导致客户端卡顿时，可截取前 N 个。已自动去重。</div>
                            </div>
                        </div>
                    </div>
                </div>
            </section>

            <section class="chapter reveal d4">
                <div class="chapter-head"><span class="no">04</span><span class="t">导入客户端</span><span class="en">Deploy</span></div>
                <div class="client-grid">
                    <div class="client-tile" onclick="generateClientLink('clash','CLASH')"><span class="c-mono">Cl</span><span class="c-name">Clash</span></div>
                    <div class="client-tile" onclick="generateClientLink('clash','STASH')"><span class="c-mono">St</span><span class="c-name">Stash</span></div>
                    <div class="client-tile" data-noxhttp onclick="generateClientLink('surge','SURGE')"><span class="c-mono">Sg</span><span class="c-name">Surge</span></div>
                    <div class="client-tile" data-noxhttp onclick="generateClientLink('sing-box','SING-BOX')"><span class="c-mono">Sb</span><span class="c-name">Sing-Box</span></div>
                    <div class="client-tile" onclick="generateClientLink('v2ray','Shadowrocket')"><span class="c-mono">Sr</span><span class="c-name">Rocket</span></div>
                    <div class="client-tile" data-noxhttp onclick="generateClientLink('quanx','QUANTUMULT X')"><span class="c-mono">Qx</span><span class="c-name">Quantumult X</span></div>
                    <div class="client-tile" data-noxhttp onclick="generateClientLink('loon','LOON')"><span class="c-mono">Ln</span><span class="c-name">Loon</span></div>
                    <div class="client-tile" onclick="generateClientLink('v2ray','V2RAYNG')"><span class="c-mono">Vn</span><span class="c-name">v2rayNG</span></div>
                    <div class="client-tile" onclick="generateClientLink('v2ray','NEKORAY')"><span class="c-mono">Nk</span><span class="c-name">NekoRay</span></div>
                    <div class="client-tile" onclick="generateClientLink('v2ray','V2RAY')"><span class="c-mono">V2</span><span class="c-name">通用导入</span></div>
                </div>
                <p class="client-note">点击将尝试一键拉起对应客户端；若唤起失败，订阅链接会自动复制到剪贴板供手动导入。Clash / Surge 等经由订阅转换服务生成对应配置。</p>
                <p class="client-note xhttp-only" id="clientNoteXhttp"><b>XHTTP 只有部分内核实现</b>：Clash（mihomo）、Stash 3.6+、Shadowrocket 2.2.66+ 与 v2rayN / v2rayNG / NekoRay 等 Xray 系客户端可用，已置灰的几个内核尚未实现该传输——sing-box 主线的 XHTTP 提案至今未合并，只有第三方 extended 分支支持。Clash / Stash 读取本机直接生成的配置，不经过订阅转换。</p>
            </section>
        </div>
    </div>
</main>

<footer class="reveal d5">
    <span>Edge Atlas · Built on Cloudflare Workers</span>
    <span><a href="https://github.com/deeeeeeeeap/cf-youxuan-ws-xhttp" target="_blank">GitHub</a> · <a href="https://github.com/deeeeeeeeap" target="_blank">@deeeeeeeeap</a></span>
</footer>

<div class="mobile-bar">
    <button type="button" class="btn-main" onclick="generateDirectLink(true)">装订订阅 <span class="arr">→</span></button>
</div>

<div class="toast-zone" id="toastZone"></div>

<script>
    const themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    function getSavedTheme() { try { return localStorage.getItem('yx-theme'); } catch (e) { return null; } }
    function systemTheme() { return themeMedia && themeMedia.matches ? 'light' : 'dark'; }
    function applyTheme(t) { document.documentElement.setAttribute('data-theme', t); }
    (function initTheme() { applyTheme(getSavedTheme() || systemTheme()); })();
    if (themeMedia) {
        const onSys = () => { if (!getSavedTheme()) applyTheme(systemTheme()); };
        themeMedia.addEventListener ? themeMedia.addEventListener('change', onSys) : themeMedia.addListener(onSys);
    }
    function toggleTheme() {
        const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
        applyTheme(next);
        try { localStorage.setItem('yx-theme', next); } catch (e) {}
    }

    const SUB_CONVERTER_URL = "${scu}";
    let switches = { switchDomain: true, switchIP: true, switchGitHub: true, switchVL: true, switchTJ: false, switchVM: false, switchTLS: true };
    let selectedTransport = 'ws';
    let selectedXhttpMode = 'stream-up';
    let lastGeneratedUrl = '';

    function showToast(msg, type = 'success') {
        const zone = document.getElementById('toastZone');
        const t = document.createElement('div');
        t.className = 'toast ' + type;
        const tic = type === 'error' ? '✕' : (type === 'info' ? 'ℹ' : '✓');
        t.innerHTML = '<span class="tic">' + tic + '</span><span>' + msg + '</span>';
        zone.appendChild(t);
        t.offsetHeight; t.classList.add('show');
        setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 460); }, 3000);
    }
    window.alert = function(msg) { showToast(msg, 'error'); };

    function copyText(text, successMsg) {
        if (!text) return;
        navigator.clipboard.writeText(text).then(function() {
            showToast(successMsg || '已复制到剪贴板', 'success');
        }).catch(function() {
            const ta = document.createElement("textarea");
            ta.value = text; ta.style.position = "fixed"; document.body.appendChild(ta); ta.focus(); ta.select();
            try { document.execCommand('copy'); showToast(successMsg || '已复制到剪贴板', 'success'); }
            catch (err) { showToast('复制失败，请手动选取文本', 'error'); }
            document.body.removeChild(ta);
        });
    }

    function updateManifest() {
        const protos = [];
        if (switches.switchVL) protos.push('VLESS');
        if (switches.switchTJ) protos.push('TROJAN');
        if (switches.switchVM) protos.push('VMESS');
        document.getElementById('mfProto').textContent = protos.length ? protos.join(' · ') : '未选择';
        document.getElementById('mfTransport').textContent = selectedTransport === 'xhttp' ? ('XHTTP · ' + selectedXhttpMode.toUpperCase()) : 'WEBSOCKET';
        const srcCount = ['switchDomain','switchIP','switchGitHub'].filter(k => switches[k]).length;
        const limitEl = document.getElementById('nodeLimit');
        const lim = limitEl ? parseInt(limitEl.value || '0', 10) : 0;
        document.getElementById('mfSources').textContent = srcCount + ' 项启用' + (lim > 0 ? ' · 上限 ' + lim : '');
        document.getElementById('mfTLS').textContent = switches.switchTLS ? '仅 TLS' : 'TLS + 明文';
    }

    function toggleAccordion() { document.getElementById('advancedAccordion').classList.toggle('open'); }

    function toggleSwitch(id) {
        switches[id] = !switches[id];
        document.getElementById(id).classList.toggle('on', switches[id]);
        updateManifest();
    }

    function vmessBlocked() { return selectedTransport === 'xhttp'; }

    // 这几个客户端的内核至今没有实现 XHTTP 传输，换任何配置格式都表达不了
    const XHTTP_UNSUPPORTED = { 'surge': 'Surge', 'sing-box': 'sing-box', 'loon': 'Loon', 'quanx': 'Quantumult X' };

    function syncTransportConstraints() {
        const blocked = vmessBlocked();
        const card = document.getElementById('btnVM');
        card.classList.toggle('disabled', blocked);
        document.getElementById('protoNote').classList.toggle('show', blocked);
        document.getElementById('clientNoteXhttp').classList.toggle('show', blocked);
        document.querySelectorAll('.client-tile[data-noxhttp]').forEach(t => t.classList.toggle('disabled', blocked));
        if (blocked && switches.switchVM) {
            switches.switchVM = false;
            card.classList.remove('active');
            showToast('已关闭 VMess：XHTTP 下生成不出可用的 VMess 链接', 'info');
        }
    }

    function toggleProtocol(switchId, buttonId) {
        if (switchId === 'switchVM' && vmessBlocked()) {
            showToast('XHTTP 下 VMess 不可用，请改用 VLESS 或 Trojan', 'error');
            return;
        }
        switches[switchId] = !switches[switchId];
        document.getElementById(buttonId).classList.toggle('active', switches[switchId]);
        updateManifest();
    }

    function selectTransport(type) {
        selectedTransport = type === 'xhttp' ? 'xhttp' : 'ws';
        document.getElementById('transportWS').classList.toggle('active', selectedTransport === 'ws');
        document.getElementById('transportXHTTP').classList.toggle('active', selectedTransport === 'xhttp');
        document.getElementById('xhttpConfigArea').classList.toggle('open', selectedTransport === 'xhttp');
        syncTransportConstraints();
        updateManifest();
    }

    function toggleCheckPill(el, checkboxId) {
        const cb = document.getElementById(checkboxId);
        cb.checked = !cb.checked;
        el.classList.toggle('active', cb.checked);
    }

    function showUrl(url) {
        document.getElementById('clientSubscriptionUrl').textContent = url;
        document.getElementById('outputWrapper').classList.add('show');
        lastGeneratedUrl = url;
    }

    function copyGeneratedLinkText() {
        const text = document.getElementById('clientSubscriptionUrl').textContent;
        if (text) copyText(text, '订阅链接已复制到剪贴板');
    }

    function buildSubscriptionUrl() {
        const domain = document.getElementById('domain').value.trim();
        const uuid = document.getElementById('uuid').value.trim();
        const customPath = document.getElementById('customPath').value.trim() || '/';
        if (!domain || !uuid) { showToast('请先填写隧道域名和 UUID / 密钥', 'error'); return ''; }
        if (!switches.switchVL && !switches.switchTJ && !switches.switchVM) { showToast('请至少选择一个协议', 'error'); return ''; }

        const baseUrl = new URL(window.location.href).origin;
        let url = baseUrl + '/' + encodeURIComponent(uuid) + '/sub?domain=' + encodeURIComponent(domain);
        url += '&epd=' + (switches.switchDomain ? 'yes' : 'no');
        url += '&epi=' + (switches.switchIP ? 'yes' : 'no');
        url += '&egi=' + (switches.switchGitHub ? 'yes' : 'no');

        const githubUrl = document.getElementById('githubUrl').value.trim();
        const customDomains = document.getElementById('customDomains').value.trim();
        if (githubUrl) url += '&piu=' + encodeURIComponent(githubUrl);
        if (customDomains) url += '&cpd=' + encodeURIComponent(customDomains);

        if (switches.switchVL) url += '&ev=yes';
        if (switches.switchTJ) url += '&et=yes';
        if (switches.switchVM) url += '&mess=yes';

        if (!document.getElementById('ipv4Enabled').checked) url += '&ipv4=no';
        if (!document.getElementById('ipv6Enabled').checked) url += '&ipv6=no';
        if (!document.getElementById('ispMobile').checked) url += '&ispMobile=no';
        if (!document.getElementById('ispUnicom').checked) url += '&ispUnicom=no';
        if (!document.getElementById('ispTelecom').checked) url += '&ispTelecom=no';

        if (switches.switchTLS) url += '&dkby=yes';

        if (selectedTransport === 'xhttp') {
            url += '&tp=xhttp';
            url += '&xhm=' + encodeURIComponent(selectedXhttpMode);
            const pad = document.getElementById('xhttpPadding').value.trim();
            if (pad) url += '&xpb=' + encodeURIComponent(pad);
        }
        if (customPath && customPath !== '/') url += '&path=' + encodeURIComponent(customPath);

        const namePrefix = (document.getElementById('namePrefix').value || '').trim();
        if (namePrefix) url += '&name=' + encodeURIComponent(namePrefix);
        const nodeLimit = parseInt(document.getElementById('nodeLimit').value || '0', 10);
        if (nodeLimit > 0) url += '&limit=' + nodeLimit;

        return url;
    }

    function generateDirectLink(copyAfter) {
        const url = buildSubscriptionUrl();
        if (!url) return '';
        showUrl(url);
        if (copyAfter) copyText(url, '订阅已装订完成并复制');
        return url;
    }

    function copyCurrentLink() {
        const url = buildSubscriptionUrl();
        if (!url) return;
        showUrl(url);
        copyText(url, '配置链接已复制到剪贴板');
    }

    function tryOpenApp(schemeUrl, fallbackCallback, timeout) {
        timeout = timeout || 2500;
        let appOpened = false, callbackExecuted = false;
        const startTime = Date.now();
        const blurHandler = function() { if (Date.now() - startTime < 3000 && !callbackExecuted) appOpened = true; };
        const hiddenHandler = function() { if (Date.now() - startTime < 3000 && !callbackExecuted) appOpened = true; };
        window.addEventListener('blur', blurHandler);
        document.addEventListener('visibilitychange', hiddenHandler);
        const iframe = document.createElement('iframe');
        iframe.style.display = 'none'; iframe.style.width = '1px'; iframe.style.height = '1px';
        iframe.src = schemeUrl; document.body.appendChild(iframe);
        setTimeout(function() {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            window.removeEventListener('blur', blurHandler);
            document.removeEventListener('visibilitychange', hiddenHandler);
            if (!callbackExecuted) { callbackExecuted = true; if (!appOpened && fallbackCallback) fallbackCallback(); }
        }, timeout);
    }

    function generateClientLink(clientType, clientName) {
        if (selectedTransport === 'xhttp' && XHTTP_UNSUPPORTED[clientType]) {
            showToast(XHTTP_UNSUPPORTED[clientType] + ' 内核未实现 XHTTP 传输，导入了也连不上；请改用 Clash / Stash / Shadowrocket 或 v2rayN 系客户端', 'error');
            return;
        }
        const subscriptionUrl = buildSubscriptionUrl();
        if (!subscriptionUrl) return;
        let finalUrl = subscriptionUrl, schemeUrl = '', displayName = clientName || '';

        if (clientType === 'v2ray') {
            showUrl(finalUrl);
            if (clientName === 'Shadowrocket') schemeUrl = 'shadowrocket://add/' + encodeURIComponent(finalUrl);
            else if (clientName === 'V2RAYNG') schemeUrl = 'v2rayng://install?url=' + encodeURIComponent(finalUrl);
            else if (clientName === 'NEKORAY') schemeUrl = 'nekoray://install-config?url=' + encodeURIComponent(finalUrl);
        } else {
            // 订阅转换服务不解析 XHTTP 的 extra 参数，Clash / Stash 直接读本机生成的 YAML
            if (selectedTransport === 'xhttp') {
                finalUrl = subscriptionUrl + '&target=clash';
            } else {
                finalUrl = SUB_CONVERTER_URL + '?target=' + clientType + '&url=' + encodeURIComponent(subscriptionUrl) + '&insert=false&emoji=true&list=false&xudp=false&udp=true&tfo=false&expand=true&scv=false&fdn=false&new_name=true';
            }
            showUrl(finalUrl);
            if (clientType === 'clash') {
                if (clientName === 'STASH') { schemeUrl = 'stash://install?url=' + encodeURIComponent(finalUrl); displayName = 'STASH'; }
                else { schemeUrl = 'clash://install-config?url=' + encodeURIComponent(finalUrl); displayName = 'CLASH'; }
            } else if (clientType === 'surge') { schemeUrl = 'surge:///install-config?url=' + encodeURIComponent(finalUrl); displayName = 'SURGE'; }
            else if (clientType === 'sing-box') { schemeUrl = 'sing-box://install-config?url=' + encodeURIComponent(finalUrl); displayName = 'SING-BOX'; }
            else if (clientType === 'loon') { schemeUrl = 'loon://install?url=' + encodeURIComponent(finalUrl); displayName = 'LOON'; }
            else if (clientType === 'quanx') { schemeUrl = 'quantumult-x://install-config?url=' + encodeURIComponent(finalUrl); displayName = 'QUANTUMULT X'; }
        }

        if (schemeUrl) {
            tryOpenApp(schemeUrl, function() { copyText(finalUrl, displayName + ' 订阅已复制，唤起失败可手动导入'); });
        } else {
            copyText(finalUrl, displayName + ' 订阅链接已复制');
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const xm = document.getElementById('xhttpMode');
        if (xm) xm.addEventListener('change', (e) => { selectedXhttpMode = e.target.value; updateManifest(); });
        syncTransportConstraints();
        updateManifest();
    });
</script>
</body>
</html>`;
}


export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const path = url.pathname;

        // 主页
        if (path === '/' || path === '') {
            const scuValue = env?.scu || scu;
            return new Response(generateHomePageV2(scuValue), {
                headers: { 'Content-Type': 'text/html; charset=utf-8' }
            });
        }

        // 测试优选API API: /test-optimize-api?url=xxx&port=443
        if (path === '/test-optimize-api') {
            if (request.method === 'OPTIONS') {
                return new Response(null, {
                    headers: {
                        'Access-Control-Allow-Origin': '*',
                        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                        'Access-Control-Allow-Headers': 'Content-Type'
                    }
                });
            }

            const apiUrl = url.searchParams.get('url');
            const port = url.searchParams.get('port') || '443';
            const timeout = parseInt(url.searchParams.get('timeout') || '3000');

            if (!apiUrl) {
                return new Response(JSON.stringify({
                    success: false,
                    error: '缺少url参数'
                }), {
                    status: 400,
                    headers: {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Access-Control-Allow-Origin': '*'
                    }
                });
            }

            try {
                const results = await 请求优选API([apiUrl], port, timeout);
                return new Response(JSON.stringify({
                    success: true,
                    results: results,
                    total: results.length,
                    message: `成功获取 ${results.length} 个优选IP`
                }, null, 2), {
                    headers: {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Access-Control-Allow-Origin': '*'
                    }
                });
            } catch (error) {
                return new Response(JSON.stringify({
                    success: false,
                    error: error.message
                }), {
                    status: 500,
                    headers: {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Access-Control-Allow-Origin': '*'
                    }
                });
            }
        }

        // 订阅请求格式: /{UUID或Password}/sub?domain=xxx&epd=yes&epi=yes&egi=yes
        const pathMatch = path.match(/^\/([^\/]+)\/sub$/);
        if (pathMatch) {
            const uuid = safeDecodePathSegment(pathMatch[1]);

            const domain = url.searchParams.get('domain');
            if (!domain) {
                return new Response('缺少域名参数', { status: 400 });
            }

            // 从URL参数获取配置。使用局部配置，避免 Worker 并发请求之间串值。
            const epdEnabled = url.searchParams.get('epd') !== 'no';
            const epiEnabled = url.searchParams.get('epi') !== 'no';
            const egiEnabled = url.searchParams.get('egi') !== 'no';
            const nativeEnabled = url.searchParams.get('native') !== 'no';
            const transportValue = normalizeTransport(url.searchParams.get('tp') || transport);
            const defaultXhttpMode = transportValue === 'xhttp' ? 'stream-up' : 'auto';
            const xhttpMode = normalizeXhttpMode(url.searchParams.get('xhm') || url.searchParams.get('xhttpMode') || defaultXhttpMode);
            const xhttpPadding = normalizeXhttpPadding(url.searchParams.get('xpb') || url.searchParams.get('x_padding_bytes'));
            const piu = url.searchParams.get('piu') || defaultIPURL;

            // 解析自定义优选域名参数
            const cpdParam = url.searchParams.get('cpd') || '';
            const customPreferredDomainsList = cpdParam ? cpdParam.split(/[\n,，\s]+/).map(d => d.trim()).filter(d => d && d.includes('.')) : [];

            // 协议选择
            const evEnabled = url.searchParams.get('ev') === 'yes' || (url.searchParams.get('ev') === null && ev);
            const etEnabled = url.searchParams.get('et') === 'yes';
            const vmEnabled = url.searchParams.get('mess') === 'yes';

            // IPv4/IPv6选择
            const ipv4Enabled = url.searchParams.get('ipv4') !== 'no';
            const ipv6Enabled = url.searchParams.get('ipv6') !== 'no';

            // 运营商选择
            const ispMobile = url.searchParams.get('ispMobile') !== 'no';
            const ispUnicom = url.searchParams.get('ispUnicom') !== 'no';
            const ispTelecom = url.searchParams.get('ispTelecom') !== 'no';

            // TLS控制
            const disableNonTLS = url.searchParams.get('dkby') === 'yes';

            // 自定义路径
            const customPath = url.searchParams.get('path') || '/';

            // 节点数量上限与命名前缀
            const maxNodes = Math.max(0, parseInt(url.searchParams.get('limit') || '0', 10) || 0);
            const namePrefix = (url.searchParams.get('name') || '').slice(0, 32);

            return await handleSubscriptionRequest(request, uuid, domain, piu, ipv4Enabled, ipv6Enabled, ispMobile, ispUnicom, ispTelecom, evEnabled, etEnabled, vmEnabled, disableNonTLS, customPath, customPreferredDomainsList, {
                epdEnabled,
                epiEnabled,
                egiEnabled,
                nativeEnabled,
                transport: transportValue,
                xhttpMode,
                xhttpPadding,
                maxNodes,
                namePrefix
            });
        }

        return new Response('Not Found', { status: 404 });
    }
};
