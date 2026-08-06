
# EPUB Compiler

Compile your own 📚 `.epub` without worrying about the standard 🔥.\
The output filename follows these rules:
- If it's part of a series: `<number> - <title>.epub`
- If it's a single book: `<title> - <author>.epub`

### Usage

```bash
deno run --allow-all epub.js metadata.json
```

## Features

- EPUB 3.3 compliant, and 2.0 compatible.
- Auto-detects the chapter titles from the `<title>` tag in your xhtml files.
- Auto-generates table of contents (`toc.ncx`, `content.opf`, `nav.xhtml`)
- Maintains the original folder structure.
- Sets the cover page with the `"cover"` json property.
- Supports nested directories and indexing of files.
- Does not compress unnecessary / hidden files or folders.

#### Example Structure

```json
{
	"title": "Harry Potter and the Philosopher’s Stone",
	"author": "J.K. Rowling",
	"date": "1997-06-26",
	"language": "en-GB",
	"publisher": "Bloomsbury",
	"series": {
		"name": "Harry Potter",
		"number": 1
	},
	"cover": "images/cover.jpg",
	"index": [
		"text/titlepage.xhtml",
		"text/dedication.xhtml",
		"text/chapter_01.xhtml",
		"text/chapter_02.xhtml",
		"text/chapter_03.xhtml",
		"text/chapter_04.xhtml",
		"text/chapter_05.xhtml",
		"text/chapter_06.xhtml",
		"text/chapter_07.xhtml",
		"text/chapter_08.xhtml",
		"text/chapter_09.xhtml",
		"text/chapter_10.xhtml",
		"text/chapter_11.xhtml",
		"text/chapter_12.xhtml",
		"text/chapter_13.xhtml",
		"text/chapter_14.xhtml",
		"text/chapter_15.xhtml",
		"text/chapter_16.xhtml",
		"text/chapter_17.xhtml"
	]
}
```

#### Nested Structure

```json
{
	"index": [
		{
			"part1.xhtml": [
				"chapter_1.xhtml",
				"chapter_2.xhtml",
				{
					"subpart_1.xhtml": [
						"chapter_3.xhtml",
						"chapter_4.xhtml"
					]
				}
			]
		},
		"part2.xhtml",
		"part3.xhtml"
	]
}
```
