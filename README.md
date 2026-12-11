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

The interface can start before dependencies are installed. Its initial sample illustration is replaced by the compiled PDF once compilation succeeds.

## Bundled font files

[`tex-assets/pack-newtx.tar.gz`](tex-assets/pack-newtx.tar.gz) contains the unmodified New TX 1.756 runtime from TeX Live (revision 78101) and supporting files from its `carlisle`, `figureversions`, `fontaxes`, `kastrup`, `mweights`, `oberdiek`, and `xpatch` packages. The archive also includes the New TX distribution notice, the LaTeX Project Public License, and source files for the generated dependencies. [CTAN New TX distribution](https://ctan.org/pkg/newtx) · [TeX Live archives](https://mirror.math.princeton.edu/pub/CTAN/systems/texlive/tlnet/archive/)

[`tex-assets/pack-unicode-fonts.tar.gz`](tex-assets/pack-unicode-fonts.tar.gz) contains the unmodified TeX Live runtime for `unicode-math`, `lm-math`, `libertinus`, `libertinus-otf`, `libertinus-fonts`, and `newunicodechar`. It includes the `fix-cm` and Linux Biolinum keyboard font dependencies, with distribution notices, licenses, and LaTeX package sources. [TeX Live archives](https://mirror.math.princeton.edu/pub/CTAN/systems/texlive/tlnet/archive/)
