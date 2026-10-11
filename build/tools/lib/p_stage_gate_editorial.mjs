import {validateEditorialReceipt} from "./p_editorial_options.mjs";

export function optionReceiptErrors(receipt, taskName, context, errors) {
  const policy = context.policy?.editorialModelOptions;
  if (!policy) return;
  if (!receipt?.routeEvidence) { errors.push(`${taskName} receipt lacks W363 route evidence`); return; }
  const checked = validateEditorialReceipt(receipt, {taskName, policy: {group: policy.group, policyHash: policy.policyHash}, requireRouteEvidence: true});
  if (!checked.ok) errors.push(...checked.errors.map(x => `${taskName}: ${x}`));
}
