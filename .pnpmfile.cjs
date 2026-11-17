// TypeDoc (Apache-2.0) reads the TypeScript compiler API, which TypeDoc 0.28 supports up to TypeScript 6.0 and
// which TypeScript 7 (the native compiler this workspace builds with) does not have. This hook gives TypeDoc a
// TypeScript 5.9 of its own, as a dependency instead of a peer, so it never sees the workspace's.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'typedoc') {
        const { typescript: _peer, ...peers } = pkg.peerDependencies ?? {};
        pkg.peerDependencies = peers;
        pkg.dependencies = { ...pkg.dependencies, typescript: '5.9.3' };
      }
      return pkg;
    },
  },
};
