import {
  OperationNodeTransformer,
  PrimitiveValueListNode,
  ValueNode,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type QueryResult,
  type UnknownRow,
} from 'kysely';
import { stringifyJson } from './sqlExpressions';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function sanitizeJsonObject(value: unknown): unknown {
  if (!isPlainObject(value)) {
    return value;
  }
  return stringifyJson(value) ?? value;
}

class WellFormedJsonTransformer extends OperationNodeTransformer {
  protected override transformValue(node: ValueNode): ValueNode {
    const value = sanitizeJsonObject(node.value);
    if (value === node.value) {
      return node;
    }
    return node.immediate ? ValueNode.createImmediate(value) : ValueNode.create(value);
  }

  protected override transformPrimitiveValueList(node: PrimitiveValueListNode): PrimitiveValueListNode {
    const values = node.values.map(sanitizeJsonObject);
    return PrimitiveValueListNode.create(values);
  }
}

/** Makes plain-object query parameters safe for PostgreSQL json/jsonb serialization. */
export class WellFormedJsonPlugin implements KyselyPlugin {
  readonly #transformer = new WellFormedJsonTransformer();

  transformQuery(args: PluginTransformQueryArgs) {
    return this.#transformer.transformNode(args.node, args.queryId);
  }

  transformResult(args: PluginTransformResultArgs): Promise<QueryResult<UnknownRow>> {
    return Promise.resolve(args.result);
  }
}
