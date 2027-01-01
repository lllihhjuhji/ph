const mangayomiSources = [{
    "id": 918273646,
    "name": "PornZooVideos",
    "lang": "en",
    "baseUrl": "https://pornzoovideos.com",
    "iconUrl": "https://pornzoovideos.com/favicon.ico",
    "version": "1.0.0",
    "sourceCodeLanguage": 1,
    "itemType": 1,
    "isManga": false,
    "isNsfw": true
}];

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

const text = (n, sel) => String((sel ? n?.selectFirst(sel) : n)?.text || "").trim();
const attr = (n, k) => String(n?.attr(k) || "").trim();

function absoluteUrl(value, base) {
    value = String(value || "").trim();
    if (!value) return "";
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
        if (!/^https?:\/\/[^/?#\s]+/i.test(value)) throw new Error("Unsupported URL.");
        return value;
    }
    const match = /^(https?):\/\/([^/?#]+)([^?#]*)(\?[^#]*)?/i.exec(base);
    if (!match) throw new Error("Bad base URL.");
    if (value.startsWith("//")) return absoluteUrl(match[1] + ":" + value, base);
    const origin = match[1] + "://" + match[2];
    const path = match[3] || "/";
    if (value.startsWith("#")) return origin + path + (match[4] || "") + value;
    if (value.startsWith("?")) return origin + path + value;
    const parts = /^([^?#]*)([\s\S]*)$/.exec(value);
    const segments = (parts[1].startsWith("/") ? parts[1] : path.slice(0, path.lastIndexOf("/") + 1) + parts[1]).split("/");
    const resolved = [];
    for (const part of segments) {
        if (part === "..") { if (resolved.length > 1) resolved.pop(); }
        else if (part !== ".") resolved.push(part);
    }
    const directory = /(?:^|\/)(?:\.|\.\.)$/.test(parts[1]);
    return origin + (resolved.join("/") || "/") + (directory && resolved.length > 1 ? "/" : "") + parts[2];
}

function coverUrl(value, base) {
    try { return absoluteUrl(value, base); } catch { return ""; }
}

class DefaultExtension extends MProvider {
    get supportsLatest() { return true; }

    get client() { return this._client || (this._client = new Client()); }

    pref(key) { try { return String(new SharedPreferences().get(key) || "").trim(); } catch { return ""; } }

    get baseUrl() {
        const url = (this.pref("base_url") || this.source.baseUrl).replace(/\/+$/, "");
        if (!/^https?:\/\/[^\/\s?#@]+$/i.test(url))
            throw new Error("Enter an http(s) site origin without a path, query or credentials.");
        return url;
    }

    getHeaders(url) {
        const origin = /^https?:\/\/[^\/?#]+/i.exec(url || "")?.[0] || this.baseUrl;
        return {
            "User-Agent": USER_AGENT,
            "Referer": origin + "/",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9"
        };
    }

    getSourcePreferences() {
        return [{
            key: "base_url",
            editTextPreference: {
                title: "Site address",
                summary: "Leave blank for the default",
                value: "",
                dialogTitle: "Site address",
                dialogMessage: "Example: https://pornzoovideos.com"
            }
        }];
    }

    async fetch(path, headers = this.getHeaders()) {
        for (let attempt = 0; attempt < 2; attempt++) {
            const res = await this.client.get(absoluteUrl(path, this.baseUrl + "/"), headers);
            if (res.statusCode >= 200 && res.statusCode < 300) return res.body;
            if (![408, 500, 502, 503, 504].includes(res.statusCode) || attempt === 1)
                throw new Error(`Request failed (HTTP ${res.statusCode}).`);
            await new Promise(r => setTimeout(r, 1000));
        }
    }

    async doc(path) {
        const html = await this.fetch(path);
        return new Document(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")).body;
    }

    cards(doc, pageUrl) {
        const list = [], seen = new Set();
        for (const card of doc.select("div.thumb")) {
            const a = card.selectFirst("a.th[href*='/film/'], a[href*='/film/']");
            if (!a) continue;
            const href = attr(a, "href");
            const m = href.match(/(\/film\/[^/?#]+\.html)/);
            if (!m) continue;
            const link = m[1];
            if (seen.has(link)) continue;
            seen.add(link);

            const img = a.selectFirst("img") || card.selectFirst("img");
            let name = attr(img, "alt") || text(card, ".title") || link.replace(/^\/film\//, "").replace(/\.html$/, "").replace(/-/g, " ");
            name = name.replace(/\s+/g, " ").trim();
            if (!name) continue;

            const image = attr(img, "src") || attr(img, "data-src") || "";
            list.push({
                name,
                link,
                imageUrl: coverUrl(image, pageUrl)
            });
        }
        return list;
    }

    hasNext(doc) {
        return !!doc.selectFirst(".pagination .item a[href], a[href*='/2/'], .pagination a[href]");
    }

    listing(path, page) {
        if (!Number.isInteger(page) || page < 1) throw new Error("Bad page number.");
        let pagePath = path;
        if (page > 1) {
            if (path.endsWith("/")) {
                pagePath = `${path}${page}/`;
            } else {
                pagePath = `${path}/${page}/`;
            }
        }
        return this.doc(pagePath).then(doc => {
            const list = this.cards(doc, absoluteUrl(pagePath, this.baseUrl + "/"));
            return { list, hasNextPage: list.length > 0 && this.hasNext(doc) };
        });
    }

    getPopular(page) {
        // Homepage / root is Top Videos
        if (page === 1) return this.listing("/", page);
        // Pagination on top is often under / or a top path; fall back to newest style
        return this.listing("/", page);
    }

    getLatestUpdates(page) {
        return this.listing("/newest/", page);
    }

    search(query, page, filters) {
        const q = String(query || "").trim();
        if (q) {
            // /s/{query}/ and /s/{query}/2/
            const slug = encodeURIComponent(q).replace(/%20/g, "+");
            return this.listing(`/s/${slug}/`, page);
        }
        const sort = filters?.find(f => f.type === "sort");
        const value = sort?.values?.[sort.state]?.value || "newest";
        if (value === "top") return this.listing("/", page);
        if (value === "long") return this.listing("/long/", page);
        return this.listing("/newest/", page);
    }

    getFilterList() {
        return [
            {
                type_name: "HeaderFilter",
                name: "Sort (ignored when searching)"
            },
            {
                type_name: "SelectFilter",
                type: "sort",
                name: "Sort",
                state: 0,
                values: [
                    { type_name: "SelectOption", name: "Newest", value: "newest" },
                    { type_name: "SelectOption", name: "Top / Popular", value: "top" },
                    { type_name: "SelectOption", name: "Longest", value: "long" }
                ]
            }
        ];
    }

    async getDetail(url) {
        let path = url;
        const m = String(url).match(/(\/film\/[^/?#]+\.html)/);
        if (m) path = m[1];
        if (!/^\/film\/.+\.html$/.test(path)) throw new Error("Bad video URL.");

        const html = await this.fetch(path);
        const doc = new Document(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")).body;

        // Title from <title> or heading
        let name = "";
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        if (titleMatch) name = titleMatch[1].trim();
        if (!name) name = text(doc, "h1") || text(doc, ".title") || path.replace(/^\/film\//, "").replace(/\.html$/, "").replace(/-/g, " ");

        // Cover / poster
        let image = "";
        const poster = html.match(/poster=["'](https?:\/\/[^"']+)["']/i);
        if (poster) image = poster[1];
        if (!image) {
            const og = html.match(/property=["']og:image["']\s+content=["']([^"']+)["']/i);
            if (og) image = og[1];
        }
        if (!image) {
            const img = doc.selectFirst("img[src*='/pics/']");
            if (img) image = attr(img, "src");
        }

        // Description
        let description = "";
        const metaDesc = html.match(/name=["']description["']\s+content=["']([^"']+)["']/i);
        if (metaDesc) description = metaDesc[1];

        // Duration from page
        let duration = "";
        const timeEl = doc.selectFirst(".time span, .time, .duration");
        if (timeEl) duration = text(timeEl);
        if (!duration) {
            const dm = html.match(/(\d{1,2}:\d{2}(?::\d{2})?)/);
            if (dm) duration = dm[1];
        }

        const chapters = [{
            name: name + (duration ? ` (${duration})` : ""),
            url: path,
            dateUpload: null,
            scanlator: null
        }];

        return {
            name,
            link: path,
            imageUrl: coverUrl(image, this.baseUrl + "/"),
            description: description || "Zoo / animal fetish video",
            author: "",
            genre: [],
            status: 1,
            chapters
        };
    }

    async getVideoList(episodeUrl) {
        let path = episodeUrl;
        const m = String(episodeUrl).match(/(\/film\/[^/?#]+\.html)/);
        if (m) path = m[1];
        if (!/^\/film\/.+\.html$/.test(path)) throw new Error("Bad episode URL.");

        const html = await this.fetch(path);
        const headers = this.getHeaders(this.baseUrl + path);

        const videos = [];
        const seen = new Set();

        // Primary: direct MP4 on video.pornzoovideos.com
        const re = /https?:\/\/video\.pornzoovideos\.com\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/gi;
        let match;
        while ((match = re.exec(html)) !== null) {
            let u = match[0].replace(/\\u0026/g, "&").replace(/&amp;/g, "&");
            // strip trailing punctuation if any
            u = u.replace(/[.,;)\]]+$/, "");
            if (seen.has(u)) continue;
            seen.add(u);
            videos.push({
                url: u,
                originalUrl: u,
                quality: "MP4",
                headers,
                subtitles: []
            });
        }

        // Fallback: any other mp4 on the page
        if (videos.length === 0) {
            const re2 = /https?:\/\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/gi;
            while ((match = re2.exec(html)) !== null) {
                let u = match[0].replace(/\\u0026/g, "&").replace(/&amp;/g, "&");
                u = u.replace(/[.,;)\]]+$/, "");
                if (seen.has(u) || u.includes("preview") || u.includes("thumb")) continue;
                seen.add(u);
                videos.push({
                    url: u,
                    originalUrl: u,
                    quality: "MP4",
                    headers,
                    subtitles: []
                });
            }
        }

        if (videos.length === 0) throw new Error("No video streams found. Try opening the page in WebView.");

        return videos;
    }
}
