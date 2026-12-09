// Derives form-input attributes (maxLength, required, min/max, type) from a
// Zod request schema, mirroring what the app's build-time macro produces so
// the standalone client enforces the same input limits as the server.

type ZodNode = {
  _zod: {
    def: {
      type: string;
      innerType?: ZodNode;
      shape?: Record<string, ZodNode>;
      element?: ZodNode;
    };
    bag: {
      minimum?: number;
      maximum?: number;
      exclusiveMinimum?: number;
      exclusiveMaximum?: number;
      format?: string;
    };
  };
};

const WRAPPERS = new Set(["optional", "nullable", "default", "prefault", "readonly", "catch"]);
const INTEGER_FORMATS = new Set(["safeint", "int32", "uint32", "int64", "uint64"]);

export function describeRequest(schema: unknown): Record<string, unknown> {
  const node = schema as ZodNode;
  if (node?._zod?.def.type !== "object") return {};
  return describe(node, "", new Set(), false);
}

function describe(
  start: ZodNode,
  name: string,
  active: Set<ZodNode>,
  parentOptional: boolean,
): Record<string, unknown> {
  let node = start;
  let optional = parentOptional;
  while (WRAPPERS.has(node._zod.def.type) && node._zod.def.innerType !== undefined) {
    if (node._zod.def.type !== "readonly" && node._zod.def.type !== "catch") {
      optional = true;
    }
    node = node._zod.def.innerType;
  }
  const def = node._zod.def;
  if (def.type === "object" && def.shape !== undefined) {
    if (active.has(node)) return {};
    active.add(node);
    const fields: Record<string, unknown> = {};
    for (const [field, child] of Object.entries(def.shape)) {
      fields[field] = describe(child, field, active, optional);
    }
    active.delete(node);
    return fields;
  }
  if (def.type === "array" && def.element !== undefined) {
    return describe(def.element, name, active, true);
  }
  return scalar(node, name, optional);
}

function scalar(node: ZodNode, name: string, optional: boolean): Record<string, unknown> {
  const props: Record<string, unknown> = { name };
  const bag = node._zod.bag;
  if (node._zod.def.type === "string") {
    if (bag.minimum !== undefined && bag.minimum > 0) {
      props.minLength = bag.minimum;
      if (!optional) props.required = true;
    }
    if (bag.maximum !== undefined) props.maxLength = bag.maximum;
    if (bag.format === "email" || bag.format === "url") {
      props.type = bag.format;
      if (!optional) props.required = true;
    }
    return props;
  }
  if (node._zod.def.type === "number") {
    const integer = bag.format !== undefined && INTEGER_FORMATS.has(bag.format);
    const step = integer ? 1 : 0;
    props.type = "number";
    props.step = integer ? 1 : "any";
    if (!optional) props.required = true;
    const min = tightest(Math.max, bag.minimum, bag.exclusiveMinimum, step);
    const max = tightest(Math.min, bag.maximum, bag.exclusiveMaximum, -step);
    if (min !== undefined) props.min = min;
    if (max !== undefined) props.max = max;
  }
  return props;
}

function tightest(
  pick: (...values: number[]) => number,
  inclusive: number | undefined,
  exclusive: number | undefined,
  integerStep: number,
): number | undefined {
  const bounds = [
    inclusive,
    exclusive === undefined ? undefined : exclusive + integerStep,
  ].filter(
    (bound): bound is number =>
      bound !== undefined && Number.isFinite(bound) && Math.abs(bound) < Number.MAX_SAFE_INTEGER,
  );
  return bounds.length === 0 ? undefined : bounds.reduce(pick);
}
