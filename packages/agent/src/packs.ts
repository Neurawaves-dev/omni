/**
 * Every pack the CLI ships, installed once. Importing a pack registers its node
 * types (so JSON scenes and `omni check` know them) and its worker module (so
 * render workers import it before drawing). JSON scenes with math or vector
 * nodes were rejected before this file existed (found by T34a).
 */
import '@omni/layout';
import '@omni/math';
import '@omni/text';
import '@omni/vector';
