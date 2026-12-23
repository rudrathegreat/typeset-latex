# Typeset

A local LaTeX workspace with syntax highlighting, project folders, a clickable section outline, compiler diagnostics, and PDF preview.

## Run

Use Node.js 22 or newer. From this folder, run:

```powershell
npm install
npm start
```

Open http://localhost:3000 and choose **Open Folder** on the home page. You can open an existing project or start with an empty folder in a browser that supports opening folders with write access. The app looks for a document with a LaTeX preamble and prefers a root-level `main.tex`. To choose another entry point, open that file and use **LaTeX → Set Active File as Main**.

Use **New File** in the Explorer toolbar to edit the suggested filename directly in the sidebar. Include the extension you want, then press **Enter** to create the file and start typing in the editor. Press **Escape** to cancel. Use the action button beside a file to rename, move, or delete it. To move a file, enter a project-relative path in an existing folder. When creating a folder, enter a nested path to create any missing parent folders. Folder actions let you create items inside a folder or delete it when empty. Use **File → Close Folder** to return home.

Typeset restores the open folder, editor tabs, main file, and drafts when you refresh. If your browser asks for folder access again, click **Resume Folder** to grant it. **File → Close Folder** returns you to the home page, where **Recent projects** lists your projects in the order you last opened them. Select a project to reopen it.

Press **Ctrl+Enter** to compile, or enable automatic compilation in **View → Settings**. Use **Ctrl+S** to save the active file. With write access, Explorer changes apply directly to disk and editor drafts are restored when you reopen the same folder. In browsers that use a file-picker import, Typeset keeps the imported copy and edits in browser storage so you can reopen them from **Recent projects**. **Save File** downloads the active file.

Choose **Source + Visual** in the workspace layout selector to preview the active `.tex` file without compiling. Choose **All three views** to see the source, visual preview, and PDF together. The visual preview loads `\includegraphics` images from the open project and renders `\caption` text with each figure. Click rendered text, a caption, or a table cell to edit it directly. Edits update the source draft as you type. Click an equation to edit its LaTeX, then choose **Apply** or press **Ctrl+Enter**. Use **Save File** to write the source draft to disk.

Drag a block by its handle to reorder it, or click the handle for **Move up** and **Move down**. Use **+** to insert a paragraph, heading, bulleted list, or numbered list. Press **Enter** to start a paragraph or continue a list, and press **/** in an empty paragraph to choose its block type. Select text to use the bold, italic, and underline toolbar or press **Ctrl+B**, **Ctrl+I**, or **Ctrl+U** (**Cmd** on macOS).

## LaTeX packages

Use `\usepackage` in the document preamble. The browser compiler loads the bundled New TX fonts on demand for `newtxtext`, `newtxmath`, and `newtx`. It also accepts `newtxtstyle` and `newtxtmath` as aliases when the project supplies no package with the requested name. [CTAN New TX distribution](https://ctan.org/pkg/newtx)

```latex
\usepackage{newtxtext,newtxmath}
```

Other bundled options include `lmodern` and `libertinus` for text and math. Use `unicode-math` with `\setmathfont{latinmodern-math.otf}` or `\setmathfont{LibertinusMath-Regular.otf}` to choose an OpenType math font. The compiler also includes packages such as `mathtools`, `siunitx`, and `fontawesome5`. [GlyphTeX package list](https://glyphx.nexonauts.com/packages)

Open the entire template folder to import its `.cls`, `.sty`, `.bst`, and `.bib` files. Use the class name in `\documentclass{myclass}` and the BibTeX style name in `\bibliographystyle{mystyle}`. A bare name can find a file at the project root, beside the main document, or in another project subfolder when the filename is unique. If multiple subfolders use the same filename, you can specify the project-relative path.

To reuse a package across projects, create `tex-assets/local` and place the package's runtime files and dependencies directly inside it. The browser compiler loads matching files as it needs them. For example, place `mypackage.sty` and its support files there, then use `\usepackage{mypackage}` and recompile.

If you already have a TeX Live installation, start Typeset with `TYPESET_TEXMF` pointing at its `texmf-dist` directory. Typeset can then find packages and dependencies in that local installation without copying each package into your project. Set the path to your installed TeX Live release.

```powershell
$env:TYPESET_TEXMF = 'C:\texlive\2026\texmf-dist'
npm start
```

The browser compiler uses XeTeX. Packages that require a different TeX engine or external programs such as Biber still need a compatible desktop build.

## Compiler output

Builds with warnings can produce a PDF, and compiler output shows the diagnostics. If a build produces no PDF, the preview retains the last available PDF from the current project.

When `\includegraphics` refers to a missing image, the bundled graphics package shows a labeled placeholder in the PDF and reports a warning in the compiler output.

The browser compiler runs XeTeX. Packages that require external processes, including `minted` and Biber, require a separate desktop TeX installation.

The interface can start before dependencies are installed. The PDF preview appears after a successful build.

## Bundled font files

[`tex-assets/pack-newtx.tar.gz`](tex-assets/pack-newtx.tar.gz) contains the unmodified New TX 1.756 runtime from TeX Live (revision 78101) and supporting files from its `carlisle`, `figureversions`, `fontaxes`, `kastrup`, `mweights`, `oberdiek`, and `xpatch` packages. The archive also includes the New TX distribution notice, the LaTeX Project Public License, and source files for the generated dependencies. [CTAN New TX distribution](https://ctan.org/pkg/newtx) · [TeX Live archives](https://mirror.math.princeton.edu/pub/CTAN/systems/texlive/tlnet/archive/)

[`tex-assets/pack-unicode-fonts.tar.gz`](tex-assets/pack-unicode-fonts.tar.gz) contains the unmodified TeX Live runtime for `unicode-math`, `lm-math`, `libertinus`, `libertinus-otf`, `libertinus-fonts`, and `newunicodechar`. It includes the `fix-cm` and Linux Biolinum keyboard font dependencies, with distribution notices, licenses, and LaTeX package sources. [TeX Live archives](https://mirror.math.princeton.edu/pub/CTAN/systems/texlive/tlnet/archive/)
