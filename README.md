# Flojoke

Flow cytometry analysis in the browser. There is no install, build step or server, and your data never leaves your machine.

**Run it:** open `index.html` in Chrome, Edge or Firefox. Click **Demo data** to try it on three generated PBMC-style samples.

## Features

- **FCS 2.0 / 3.0 / 3.1 reader.** Handles float, double and integer data, either byte order, `$PnE` log amplification and bit masking. It also reads the `$SPILLOVER` / `SPILL` matrix.
- **Compensation.** The acquisition matrix is applied automatically and adds `Comp-*` channels. You can edit the matrix (as %) for one sample or for all samples.
- **Plots.** Pseudocolor (density) with four color maps, dot plots and histograms. Histograms can be overlaid across all samples, normalized to % of max.
- **Axis scales.** Linear, log and biexponential (arcsinh with an adjustable cofactor), with editable min and max. Click an axis label or ⚙ to change them.
- **Hierarchical gating.** Rectangle, polygon, quadrant and range gates. You can move them, reshape them by their handles, rename them by double-clicking in the tree, and delete them (Del).
  - A gate drawn to the edge of a plot also includes the off-scale events piled up on that edge.
  - The gate tree is shared, so every gate applies to every sample.
- **Statistics.** Count, % of parent and % of total, plus median, mean and robust CV for each channel.
- **Batch table.** Any statistic for every population across every sample, with CSV export.
- **Workspace.** Save gates, axes and compensation to JSON and load them back. You can also export the plot as PNG or any population as a new FCS 3.1 file.

Keyboard: `V` select · `R` rectangle/range · `P` polygon · `Q` quadrant · `Esc` cancel · `Del` delete gate.

## Layout

| File | Purpose |
| --- | --- |
| `js/fcs.js` | FCS parser/writer, matrix inversion, compensation |
| `js/transforms.js` | Axis transforms, scales, tick generation |
| `js/gates.js` | Gate membership and population hierarchy |
| `js/plot.js` | Canvas rendering (density, histogram, axes) |
| `js/demo.js` | Seeded synthetic sample generator |
| `js/app.js` | UI state, interaction and dialogs |
