/* Preview-only geometry. All vertices enter the existing skinning pipeline. */
(function (root) {
  'use strict';
  var G = root.G;
  if (!G) return;

  function chest(vertex, tri, quad, outline) {
    var count = outline.length, cy = 0, cz = 0, ids = [];
    for (var i = 0; i < count; i++) { cy += outline[i][0]; cz += outline[i][1]; }
    cy /= count; cz /= count;
    // A closed cuirass: dark thickness, a brass bevel, and inset steel facets.
    // The inset is on the same pyramid as plateDetail(..., .95), so fittings
    // sit on the actual surface instead of floating in front of the animation.
    for (var ring = 0; ring < 3; ring++) for (i = 0; i < count; i++) {
      var scale = ring === 2 ? .82 : 1;
      ids.push(vertex(3, ring === 0 ? 5.8 : ring === 1 ? 6.6 : 6.6 + .95 * .18,
        cy + (outline[i][0] - cy) * scale, cz + (outline[i][1] - cz) * scale));
    }
    var center = vertex(3, 7.55, cy, cz);
    for (i = 0; i < count; i++) {
      var j = (i + 1) % count;
      quad(ids[i], ids[j], ids[count + j], ids[count + i], 10);
      quad(ids[count + i], ids[count + j], ids[count * 2 + j], ids[count * 2 + i], 6);
      tri(center, ids[count * 2 + i], ids[count * 2 + j], 0);
    }
    for (i = 1; i < count - 1; i++) tri(ids[0], ids[i + 1], ids[i], 10);
  }

  function enrich(p) {
    var plate = p.plate, hull = p.hull, detail = p.plateDetail;
    var chestOutline = p.chestOutline;
    // Broad chased bands remain legible at the game's native pixel scale.
    detail(3, 6.6, chestOutline, .95, 0, 1.2, 5.5, .65, 6);
    detail(3, 6.6, chestOutline, .95, 0, -.65, .85, 3.1, 6);
    for (var s = -1; s <= 1; s += 2) {
      detail(3, 6.6, chestOutline, .95, s * 3.3, -2.4, .9, .75, 5);
      // Raised cheek planes stop below the eyes and inherit the head matrix.
      var cheek = [[s * 1.1, .25], [s * 3.7, .6], [s * 4.45, 1.65], [s * 2.45, 1.35]];
      if (s < 0) cheek.reverse();
      plate(5, 5.71, cheek, .20, 3, .23);
      var shoulder = s > 0 ? 6 : 10, fore = s > 0 ? 8 : 12;
      var shin = s > 0 ? 15 : 18, foot = shin + 1;
      // Overlapping shoulder lames with volume on the top and outer contour.
      hull(shoulder, .05, s * 2.1, [[2.6, 3.5, 2.5], [2.05, 4.35, 3.1], [1.45, 4.55, 3.35]], 6);
      var arm = [[-1.5, -3.6], [1.5, -3.6], [1.8, -.25], [1.35, .8], [-1.35, .8], [-1.8, -.25]];
      plate(fore, 2.12, arm, .55, 0, .45);
      detail(fore, 2.12, arm, .45, 0, -2.8, 2.3, .6, 6);
      detail(fore, 2.12, arm, .45, 0, -.2, .6, 1.5, 5);
      // Lower shin plates make the boot silhouette and knee separation readable.
      var greave = [[-1.6, -4.45], [1.6, -4.45], [1.85, -2.05], [-1.85, -2.05]];
      plate(shin, 2.25, greave, .38, 10, .28);
      detail(shin, 2.25, greave, .28, 0, -3.1, .6, 2.15, 6);
      // A beveled toe cap follows the ankle including running and landing.
      hull(foot, 3.65, 0, [[1.2, 1.3, 1.65], [.35, 1.9, 2.35], [-.5, 1.8, 2.32]], 0);
    }
    // Hat seams and crown panels share the original contour; no emissive trim.
    p.frontDetail(5, 5.31, 1.7, 6.85, 1.25, .85, 6, 0, .1 / 1.8);
  }

  G.RenderStudyModel = { chest: chest, enrich: enrich };
})(typeof window === 'undefined' ? globalThis : window);
