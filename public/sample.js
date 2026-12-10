export const sampleName = 'Differential Geometry';
export const sampleFiles = {
  'main.tex': String.raw`\documentclass[11pt,a4paper]{article}

% Packages
\usepackage[margin=1in]{geometry}
\usepackage{amsmath, amssymb}
\usepackage{graphicx}
\usepackage{hyperref}

% Document information
\title{On the Geometry of\\Curved Surfaces}
\author{Alex Morgan}
\date{October 2025}

\begin{document}
\maketitle

\begin{abstract}
These notes introduce the intrinsic geometry of smooth surfaces.
We review the first fundamental form, derive Gaussian curvature,
and illustrate the theory with the unit sphere.
\end{abstract}

\section{Introduction}

The geometry of a surface can be studied from within the surface
itself. Intrinsic quantities such as arc length and Gaussian
curvature depend only on the metric, regardless of how the surface
is embedded in space.

\section{Preliminaries}
\subsection{The first fundamental form}

Let $X(u,v)$ be a smooth parametrization of a surface.
The first fundamental form is given by
\begin{equation}
  I = E\,du^2 + 2F\,du\,dv + G\,dv^2.
\end{equation}

\section{Gaussian Curvature}

Gaussian curvature is the product of the principal curvatures at a point.

\subsection{Example: the unit sphere}
The unit sphere has constant Gaussian curvature $K = 1$.

\section{Conclusion}
The first fundamental form determines the intrinsic geometry of a surface.

\end{document}
`,
  'references.bib': `@book{doCarmo1976,
  title     = {Differential Geometry of Curves and Surfaces},
  author    = {do Carmo, Manfredo P.},
  year      = {1976},
  publisher = {Prentice Hall}
}
`,
  'figures/.keep': ''
};
