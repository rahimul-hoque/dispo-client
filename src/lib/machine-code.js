// Short, readable machine code: type + the end of the machine's id, e.g.
// "VM_3C7671E". Sent to PayStation as the payment reference, so it must
// match machineCode() in dispo-server/index.js exactly.
const TYPE_CODES = { vending_machine: "VM", coffee_machine: "CM", juice_machine: "JM" };

export function machineCode(device) {
  if (!device?._id) return "";
  const type = TYPE_CODES[device.deviceType] || "MC";
  return `${type}_${String(device._id).slice(-7).toUpperCase()}`;
}
