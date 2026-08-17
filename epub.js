
import { join, dirname, relative, basename, extname } from "jsr:@std/path";
import { stringify } from "jsr:@libs/xml/stringify";

function getMime(path) {
	switch (extname(path).toLowerCase()) {
		case ".xhtml": case ".html": return "application/xhtml+xml";
		case ".css": return "text/css";
		case ".jpg": case ".jpeg": return "image/jpeg";
		case ".png": return "image/png";
		case ".gif": return "image/gif";
		case ".svg": return "image/svg+xml";
		case ".webp": return "image/webp";
		case ".woff": return "font/woff";
		case ".woff2": return "font/woff2";
		case ".ttf": return "font/ttf";
		case ".otf": return "font/otf";
		case ".ncx": return "application/x-dtbncx+xml";
		default: return "application/octet-stream";
	}
}

function sanitizeFilename(name) {
	return String(name).replace(/[/\\?%*:|"<>]/g, "").trim();
}

function sanitize(filename) {
	let id = filename.replace(/[^a-zA-Z0-9_\-]/g, "_");
	if (/^[0-9\-]/.test(id)) id = "_" + id;
	return id;
}

/// Compares two paths so entries sort alphabetically within each folder,
/// with a file sorting before a deeper path that shares its name as a prefix.
function comparePaths(a, b) {
	const segA = a.split("/"), segB = b.split("/");
	const len = Math.min(segA.length, segB.length);
	for (let i = 0; i < len; i++) {
		if (segA[i] === segB[i]) continue;
		if (i === segA.length - 1 && i !== segB.length - 1) return -1;
		if (i === segB.length - 1 && i !== segA.length - 1) return 1;
		return segA[i].localeCompare(segB[i]);
	}
	return segA.length - segB.length;
}

function generateFileID(href, used) {
	const base = sanitize(basename(href, extname(href)));
	let candidate = base, counter = 1;
	while (used.has(candidate)) {
		candidate = `${base}-${counter}`;
		counter++;
	}
	used.add(candidate);
	return candidate;
}

function decodeHTMLEntities(text) {
	return text
		.replace(/&amp;/g,  "&")
		.replace(/&lt;/g,   "<")
		.replace(/&gt;/g,   ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g,  "'");
}

async function getHTMLTitle(path, fallback) {
	try {
		const text = await Deno.readTextFile(path);
		const match = text.match(/<title>(.*?)<\/title>/i);
		if (match && match[1].trim()) {
			// unescape entities so @libs/xml doesn't double-escape them:
			return decodeHTMLEntities(match[1].trim());
		}
	} catch { console.warn(`Warning: Could not read title from ${path}.`); }
	return fallback;
}
async function getAllFiles(directory) {
	const files = [];
	for await (const entry of Deno.readDir(directory)) {
		// exclude hidden files and hidden directories (e.g. .git, .DS_Store)
		if (entry.name.startsWith(".")) continue;
		const path = join(directory, entry.name);
		if (entry.isDirectory) files.push(...(await getAllFiles(path)));
		else if (entry.isFile) {
			const ext = extname(entry.name);
			const nam = basename(entry.name, ext);
			// exclude files with no extension or no name
			if (!ext || !nam) continue;
			files.push(path);
		}
	}
	return files;
}

async function parseIndexTree(items, source) {
	const nodes = [];
	for (const item of items) {
		if (typeof item === "string") {
			const posixFile = item.replace(/\\/g, "/");
			const fullFilePath = join(source, posixFile);
			const title = await getHTMLTitle(fullFilePath, basename(posixFile, extname(posixFile)));
			nodes.push({ file: posixFile, title, children: [] });
		} else {
			const file = Object.keys(item)[0];
			const posixFile = file.replace(/\\/g, "/");
			const fullFilePath = join(source, posixFile);
			const title = await getHTMLTitle(fullFilePath, basename(posixFile, extname(posixFile)));
			const children = await parseIndexTree(item[file], source);
			nodes.push({ file: posixFile, title, children });
		}
	}
	return nodes;
}

function flattenTree(nodes) {
	const flat = [];
	for (const node of nodes) {
		flat.push(node);
		if (node.children && node.children.length > 0)
			flat.push(...flattenTree(node.children));
	}
	return flat;
}

/// Builds nested `<ol>`, `<li>` structure for `nav.xhtml`.
function buildNavOl(nodes) {
	return {
		ol: { li: nodes.map(node => {
			const content = { a: { "@href": node.file, "#text": node.title } };
			if (node.children && node.children.length > 0)
				content.ol = buildNavOl(node.children).ol;
			return content;
		}) },
	};
}

/// Builds nested `<navPoint>` structure for `toc.ncx`.
function buildNcxNavPoints(nodes, state = { playOrder: 1 }) {
	return nodes.map((node) => {
		const currentOrder = state.playOrder++;
		const navPoint = {
			"@id": `navpoint-${currentOrder}`,
			"@playOrder": currentOrder,
			navLabel: { text: node.title },
			content: { "@src": node.file },
		};
		if (node.children && node.children.length > 0)
			navPoint.navPoint = buildNcxNavPoints(node.children, state);
		return navPoint;
	});
}

async function cleanup(source) {
	const paths = [
		join(source, "mimetype"),
		join(source, "nav.xhtml"),
		join(source, "toc.ncx"),
		join(source, "content.opf"),
		join(source, "META-INF"),
	];
	for (const p of paths)
		try { await Deno.remove(p, { recursive: true }); } catch { }
}

async function buildEPUB(jsonPath) {
	const source = dirname(jsonPath);
	const metadataFile = basename(jsonPath);
	const rawJson = await Deno.readTextFile(jsonPath);
	const meta = JSON.parse(rawJson);
	const uuid = crypto.randomUUID();
	const modifiedDate = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
	const xmlOpts = { format: { indent: "\t" } };

	const indexTree = await parseIndexTree(meta.index, source);
	const flatIndex = flattenTree(indexTree);

	const allDiskFiles = await getAllFiles(source);
	const usedIDs = new Set();
	const nav_href = "nav.xhtml", ncx_href = "toc.ncx";

	const manifestEntries = [
		{ href: nav_href, mediaType: "application/xhtml+xml", properties: "nav" },
		{ href: ncx_href, mediaType: "application/x-dtbncx+xml" },
	];

	for (const fullPath of allDiskFiles) {
		const relativePath = relative(source, fullPath).replace(/\\/g, "/");
		if (
			relativePath === metadataFile  ||
			relativePath === "mimetype"    ||
			relativePath === "nav.xhtml"   ||
			relativePath === "toc.ncx"     ||
			relativePath === "content.opf" ||
			relativePath.startsWith("META-INF/") ||
			relativePath.endsWith(".epub")
		) continue;
		const mediaType = getMime(relativePath);
		let properties = undefined;
		if (meta.cover && relativePath === meta.cover.replace(/\\/g, "/"))
			properties = "cover-image";
		manifestEntries.push({ href: relativePath, mediaType, properties });
	}

	// Sort into alphabetical folder-structure-path order before minting IDs,
	// so both the <manifest> listing and its generated IDs are deterministic.
	manifestEntries.sort((a, b) => comparePaths(a.href, b.href));
	const manifestItems = manifestEntries.map(entry => ({
		id: generateFileID(entry.href, usedIDs),
		...entry,
	}));

	const containerXML = stringify({
		"@version": "1.0",
		"@encoding": "UTF-8",
		container: {
			"@version": "1.0",
			"@xmlns": "urn:oasis:names:tc:opendocument:xmlns:container",
			rootfiles: {
				rootfile: {
					"@full-path": "content.opf",
					"@media-type": "application/oebps-package+xml",
				}
			}
		}
	}, xmlOpts);

	const navXHTML = stringify({
		"@version": "1.0",
		"@encoding": "UTF-8",
		html: {
			"@xmlns": "http://www.w3.org/1999/xhtml",
			"@xmlns:epub": "http://www.idpf.org/2007/ops",
			"@xml:lang": meta.language,
			head: {
				meta: { "@charset": "utf-8" },
				title: meta.title
			},
			body: {
				nav: {
					"@epub:type": "toc",
					"@id": "toc",
					...buildNavOl(indexTree)
				}
			}
		}
	}, xmlOpts);

	const tocNCX = stringify({
		"@version": "1.0",
		"@encoding": "UTF-8",
		ncx: {
			"@xmlns": "http://www.daisy.org/z3986/2005/ncx/",
			"@version": "2005-1",
			head: {
				meta: [
					{ "@name": "dtb:uid", "@content": `urn:uuid:${uuid}` },
					{ "@name": "dtb:depth", "@content": "1" },
					{ "@name": "dtb:totalPageCount", "@content": "0" },
					{ "@name": "dtb:maxPageNumber", "@content": "0" }
				]
			},
			docTitle: { text: meta.title },
			navMap: { navPoint: buildNcxNavPoints(indexTree) }
		},
	}, xmlOpts);

	// content.opf
	const metadata = {
		"@xmlns:dc": "http://purl.org/dc/elements/1.1/",
		"dc:identifier": [ { "@id": "pub-id", "#text": `urn:uuid:${uuid}` } ],
		"dc:title": { "@id": "pub-title", "#text": meta.title },
		"dc:language": meta.language,
		"dc:creator": { "@id": "author", "#text": meta.author },
		"dc:publisher": "", // placeholder for later
		"dc:date": meta.date,
		meta: [ { "@property": "dcterms:modified", "#text": modifiedDate } ]
	};

	const coverItem = manifestItems.find(m => m.properties === "cover-image");
	if (coverItem) metadata.meta.push({ "@name": "cover", "@content": coverItem.id });

	if (meta.publisher) metadata["dc:publisher"] = meta.publisher;
	else delete metadata["dc:publisher"];

	if (meta.isbn) {
		// X can be the last digit of an ISBN-10...
		const isbn = meta.isbn.startsWith("urn:isbn:")
			? meta.isbn : `urn:isbn:${meta.isbn.replace(/[^0-9X]/gi, "")}`;
		metadata["dc:identifier"].push({ "@id": "isbn-id", "#text": isbn });
	}

	if (meta.genre) metadata["dc:subject"] = Array.isArray(meta.genre) ? meta.genre : [meta.genre];

	if (meta.series) metadata.meta.push(
		{ "@id": "series", "@property": "belongs-to-collection", "#text": meta.series.name },
		{ "@refines": "#series", "@property": "collection-type", "#text": "series" },
		{ "@refines": "#series", "@property": "group-position", "#text": String(meta.series.number) }
	);

	const ncxItem = manifestItems.find(m => m.href === ncx_href);

	const contentOpf = stringify({
		"@version": "1.0",
		"@encoding": "UTF-8",
		package: {
			"@xmlns": "http://www.idpf.org/2007/opf",
			"@version": "3.0",
			"@unique-identifier": "pub-id",
			metadata: metadata,
			manifest: {
				item: manifestItems.map(item => {
					const node = {
						"@id": item.id,
						"@href": item.href,
						"@media-type": item.mediaType,
					};
					if (item.properties) node["@properties"] = item.properties;
					return node;
				}),
			},
			spine: {
				"@toc": ncxItem.id,
				itemref: flatIndex.map(entry => {
					const item = manifestItems.find(m => m.href === entry.file);
					return item ? { "@idref": item.id } : null;
				}).filter(Boolean)
			}
		}
	}, xmlOpts);

	await Deno.writeTextFile(join(source, "mimetype"), "application/epub+zip");
	await Deno.mkdir(join(source, "META-INF"), { recursive: true });
	await Deno.writeTextFile(join(source, "META-INF", "container.xml"), containerXML);
	await Deno.writeTextFile(join(source, "nav.xhtml"), navXHTML);
	await Deno.writeTextFile(join(source, "toc.ncx"), tocNCX);
	await Deno.writeTextFile(join(source, "content.opf"), contentOpf);

	const safeTitle = sanitizeFilename(meta.title);
	const safeAuthor = sanitizeFilename(meta.author || "");
	const epubFilename = (meta.series && meta.series.number !== undefined)
		? `${meta.series.number} - ${safeTitle}.epub`
		: `${safeTitle} - ${safeAuthor}.epub`;
	const epubPath = join(source, epubFilename);

	try { await Deno.remove(epubPath); } catch { }

	const cmdStep1 = new Deno.Command("zip", {
		args: ["-X0", epubFilename, "mimetype"],
		cwd: source,
	});
	const outStep1 = await cmdStep1.output();

	if (!outStep1.success) {
		console.error("Failed to add mimetype:", new TextDecoder().decode(outStep1.stderr));
		Deno.exit(1);
	}

	const cmdStep2 = new Deno.Command("zip", {
		args: [
			"-rX9", epubFilename, ".", "-x", "mimetype",
			"*.epub", ".DS_Store", "*/.DS_Store", ".*", "*/.*" // exclusions
		],
		cwd: source
	});
	const outStep2 = await cmdStep2.output();

	if (!outStep2.success) {
		console.error("Failed to package:", new TextDecoder().decode(outStep2.stderr));
		Deno.exit(1);
	}

	console.log(`Successfully packed: "${epubPath}"`);

	await cleanup(source);
}

if (Deno.args.length === 0) {
	console.error("Usage: deno run --allow-all pack_epub.js <metadata.json>");
	Deno.exit(1);
}

await buildEPUB(Deno.args[0]);
