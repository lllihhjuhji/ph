const mangayomiSources = [{
    "id": 918273645,
    "name": "UnusualPornX",
    "lang": "en",
    "baseUrl": "https://unusualpornx.com",
    "iconUrl": "https://unusualpornx.com/contents/esdeeypgmbpd/theme/logo.png",
    "version": "1.0.1",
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
                dialogMessage: "Example: https://unusualpornx.com"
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
        for (const card of doc.select("div.item")) {
            const a = card.selectFirst("a[href*='/video/']");
            if (!a) continue;
            const href = attr(a, "href");
            const m = href.match(/\/video\/(\d+)\/([^/?#]+)/);
            if (!m) continue;
            const link = `/video/${m[1]}/${m[2]}/`;
            if (seen.has(link)) continue;
            seen.add(link);
            const name = text(card, "strong.title") || text(a, "strong.title") || attr(a, "title") || m[2].replace(/-/g, " ");
            if (!name) continue;
            const img = card.selectFirst("img.thumb") || card.selectFirst("img");
            const image = attr(img, "data-original") || attr(img, "data-src") || attr(img, "src") || "";
            list.push({
                name,
                link,
                imageUrl: coverUrl(image, pageUrl)
            });
        }
        return list;
    }

    hasNext(doc) {
        return !!doc.selectFirst("li.page a[href], a.next, .pagination a[href*='/']");
    }

    listing(path, page) {
        if (!Number.isInteger(page) || page < 1) throw new Error("Bad page number.");
        let pagePath = path;
        if (page > 1) {
            if (path.includes("?")) {
                pagePath = `${path}&from=${page}`;
            } else if (path.endsWith("/")) {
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
        return this.listing("/most-popular/", page);
    }

    getLatestUpdates(page) {
        return this.listing("/latest-updates/", page);
    }

    search(query, page, filters) {
        const q = String(query || "").trim();
        if (q) {
            return this.listing(`/search/?q=${encodeURIComponent(q)}`, page);
        }
        // Category filter if present
        const cat = filters?.find(f => f.type === "category");
        const catVal = cat?.values?.[cat.state]?.value;
        if (catVal) {
            return this.listing(`/categories/${catVal}/`, page);
        }
        const sort = filters?.find(f => f.type === "sort");
        const value = sort?.values?.[sort.state]?.value || "most-popular";
        return this.listing(`/${value}/`, page);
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
                    { type_name: "SelectOption", name: "Most Popular", value: "most-popular" },
                    { type_name: "SelectOption", name: "Latest", value: "latest-updates" },
                    { type_name: "SelectOption", name: "Top Rated", value: "top-rated" }
                ]
            },
            {
                type_name: "HeaderFilter",
                name: "Category"
            },
            {
                type_name: "SelectFilter",
                type: "category",
                name: "Category",
                state: 0,
                values: [
                    { type_name: "SelectOption", name: "All", value: "" },
                    { type_name: "SelectOption", name: "Tentacles", value: "tentacles" },
                    { type_name: "SelectOption", name: "Futanari", value: "futanari" },
                    { type_name: "SelectOption", name: "Time Stop", value: "time-stop" },
                    { type_name: "SelectOption", name: "Monsters", value: "monsters" },
                    { type_name: "SelectOption", name: "Parasites", value: "parasites" },
                    { type_name: "SelectOption", name: "Demons", value: "demons" },
                    { type_name: "SelectOption", name: "Vampires", value: "vampires" },
                    { type_name: "SelectOption", name: "Zombies / Undead", value: "zombies-undead" },
                    { type_name: "SelectOption", name: "Mind Control", value: "mind-control" },
                    { type_name: "SelectOption", name: "Transformation", value: "transformation" },
                    { type_name: "SelectOption", name: "Sex Robots", value: "sex-robots" },
                    { type_name: "SelectOption", name: "Sci-Fi Experiments", value: "sci-fi-experiments" },
                    { type_name: "SelectOption", name: "Cosplay & Parody", value: "cosplay-parody" },
                    { type_name: "SelectOption", name: "Dark Rituals", value: "dark-rituals" },
                    { type_name: "SelectOption", name: "Ghosts", value: "ghosts" },
                    { type_name: "SelectOption", name: "Psycho Maniac", value: "psycho-maniac" },
                    { type_name: "SelectOption", name: "Dark Taboo", value: "dark-taboo" },
                    { type_name: "SelectOption", name: "Extreme Filth", value: "extreme-filth" }
                ]
            }
        ];
    }

    async getDetail(url) {
        // Accept relative /video/ID/slug/ or full URL
        let path = url;
        const m = String(url).match(/(\/video\/\d+\/[^/?#]+\/?)/);
        if (m) path = m[1];
        if (!/^\/video\/\d+\//.test(path)) throw new Error("Bad video URL.");

        const html = await this.fetch(path);
        const doc = new Document(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")).body;

        const name = text(doc, "h1") || text(doc, ".title") || "Untitled";
        const img = doc.selectFirst("meta[property='og:image']")?.attr("content")
            || attr(doc.selectFirst("img.thumb"), "src")
            || attr(doc.selectFirst(".player img"), "src")
            || "";

        // Description from meta or video info
        let description = "";
        const metaDesc = doc.selectFirst("meta[name='description']");
        if (metaDesc) description = attr(metaDesc, "content");
        if (!description) description = text(doc, ".description") || text(doc, ".video-info");

        // Tags / categories as genre
        const genre = [];
        for (const t of doc.select("a[href*='/categories/'], a[href*='/tags/']")) {
            const g = text(t);
            if (g && !genre.includes(g)) genre.push(g);
        }

        // Duration from flashvars or page
        let duration = "";
        const durMatch = html.match(/video_duration['"]?\s*[:=]\s*['"]?(\d+)/i)
            || html.match(/duration['"]?\s*[:=]\s*['"]?([\d:]+)/i);
        if (durMatch) duration = durMatch[1];

        // Single "chapter" = the video itself
        const chapters = [{
            name: name + (duration ? ` (${duration})` : ""),
            url: path,
            dateUpload: null,
            scanlator: null
        }];

        return {
            name,
            link: path,
            imageUrl: coverUrl(img, this.baseUrl + "/"),
            description: description || "Unusual / extreme fetish video",
            author: "",
            genre,
            status: 1, // completed
            chapters
        };
    }

    async getVideoList(episodeUrl) {
        let path = episodeUrl;
        const m = String(episodeUrl).match(/(\/video\/\d+\/[^/?#]+\/?)/);
        if (m) path = m[1];
        if (!/^\/video\/\d+\//.test(path)) throw new Error("Bad episode URL.");

        const html = await this.fetch(path);
        // Stronger headers for get_file CDN
        const headers = {
            "User-Agent": USER_AGENT,
            "Referer": this.baseUrl + path,
            "Origin": this.baseUrl,
            "Accept": "*/*",
            "Accept-Language": "en-US,en;q=0.9"
        };

        const videos = [];
        const seen = new Set();

        // KVS flashvars: video_url / video_alt_url / video_alt_url2 ...
        const urls = {};
        const texts = {};
        let match;
        const urlRe = /(video(?:_alt)?_url\d*)\s*:\s*['"]([^'"]+)['"]/gi;
        while ((match = urlRe.exec(html)) !== null) {
            const key = match[1];
            urls[key] = match[2].replace(/\\u0026/g, "&").replace(/&amp;/g, "&");
        }
        const textRe = /(video(?:_alt)?_url\d*_text)\s*:\s*['"]([^'"]+)['"]/gi;
        while ((match = textRe.exec(html)) !== null) {
            // video_alt_url2_text → key video_alt_url2
            const key = match[1].replace(/_text$/, "");
            texts[key] = match[2];
        }

        for (const key of Object.keys(urls)) {
            const u = urls[key];
            if (!u || !u.includes(".mp4")) continue;
            const q = (texts[key] || "").trim();
            // skip preview / low-value entries
            if (/preview/i.test(q) || /preview/i.test(u)) continue;
            if (seen.has(u)) continue;
            seen.add(u);
            videos.push({
                url: u,
                originalUrl: u,
                quality: q || "MP4",
                headers,
                subtitles: []
            });
        }

        // Fallback: any get_file mp4
        if (videos.length === 0) {
            const mp4Re = /(https?:\/\/[^"'\s<>\\]+get_file[^"'\s<>\\]+\.mp4[^"'\s<>\\]*)/gi;
            while ((match = mp4Re.exec(html)) !== null) {
                let u = match[1].replace(/\\u0026/g, "&").replace(/&amp;/g, "&");
                u = u.replace(/[.,;)\]]+$/, "");
                if (seen.has(u) || /preview|screenshot/i.test(u)) continue;
                seen.add(u);
                videos.push({ url: u, originalUrl: u, quality: "MP4", headers, subtitles: [] });
            }
        }

        // Last resort: embed page
        if (videos.length === 0) {
            const embedMatch = html.match(/\/embed\/(\d+)/);
            if (embedMatch) {
                const embedHtml = await this.fetch(`/embed/${embedMatch[1]}`);
                const em = /https?:\/\/[^"'\s<>\\]+get_file[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/gi;
                while ((match = em.exec(embedHtml)) !== null) {
                    let u = match[0].replace(/\\u0026/g, "&");
                    if (seen.has(u) || /preview/i.test(u)) continue;
                    seen.add(u);
                    videos.push({ url: u, originalUrl: u, quality: "MP4", headers, subtitles: [] });
                }
            }
        }

        if (videos.length === 0) throw new Error("No video streams found. Try opening the page in WebView.");

        // Higher quality first (720p before 480p)
        videos.sort((a, b) => {
            const qa = parseInt(String(a.quality).replace(/\D/g, ""), 10) || 0;
            const qb = parseInt(String(b.quality).replace(/\D/g, ""), 10) || 0;
            return qb - qa;
        });

        return videos;
    }
}

