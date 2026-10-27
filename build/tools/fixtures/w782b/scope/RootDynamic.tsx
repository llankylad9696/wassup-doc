import "safe-package/subpath";

const dependencyName = "dynamic-unverified";
export const loadDynamic = () => import(dependencyName);
