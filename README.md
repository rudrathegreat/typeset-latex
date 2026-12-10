# Typeset

A local LaTeX workspace with syntax highlighting, project folders, a clickable section outline, compiler diagnostics, and PDF preview.

## Run

Use Node.js 22 or newer. From this folder, run:

```powershell
npm install
npm start
```

Open http://localhost:3000. The included example opens in the editor. Choose **Open Folder** to work on a project. The app looks for a document with a LaTeX preamble and prefers a root-level `main.tex`. To choose another entry point, open that file and use **LaTeX → Set Active File as Main**.

Press **Ctrl+Enter** to compile, or enable automatic compilation in **View → Settings**. Use **Ctrl+S** to save the active file. Chromium browsers can save directly into a folder opened with write access. With a file-picker import, Save File downloads a copy. Editor changes also persist in browser storage.

The browser worker runs a WebAssembly build of XeTeX with a bundled package collection. It loads the bundled [New TX fonts](https://ctan.org/pkg/newtx) on demand for `newtxtext`, `newtxmath`, and `newtx`. It also accepts `newtxtstyle` and `newtxtmath` as aliases for `newtxtext` and `newtxmath` when the project supplies no package with the requested name.

Open the entire template folder to import its `.cls`, `.sty`, `.bst`, and `.bib` files. Use the class name in `\documentclass{myclass}` and the BibTeX style name in `\bibliographystyle{mystyle}`. A bare name can find a file at the project root, beside the main document, or in another project subfolder when the filename is unique. If multiple subfolders use the same filename, you can specify the project-relative path.

Builds with warnings can produce a PDF, and compiler output shows the diagnostics. If a build produces no PDF, the preview retains the last available PDF from the current project.

When `\includegraphics` refers to a missing image, the bundled graphics package shows a labeled placeholder in the PDF and reports a warning in the compiler output.

Packages that require external processes, including `minted` and Biber, are outside the bundled engine's capabilities. The engine's package list is at https://glyphx.nexonauts.com/packages.

The interface can start before dependencies are installed. Its initial sample illustration is replaced by the compiled PDF once compilation succeeds.

## Bundled New TX files

[`tex-assets/pack-newtx.tar.gz`](tex-assets/pack-newtx.tar.gz) contains the unmodified New TX 1.756 runtime from TeX Live (revision 78101) and supporting files from its `carlisle`, `figureversions`, `fontaxes`, `kastrup`, `mweights`, `oberdiek`, and `xpatch` packages. The archive also includes the New TX distribution notice, the LaTeX Project Public License, and source files for the generated dependencies. [CTAN New TX distribution](https://ctan.org/pkg/newtx) · [TeX Live archives](https://mirror.math.princeton.edu/pub/CTAN/systems/texlive/tlnet/archive/)
