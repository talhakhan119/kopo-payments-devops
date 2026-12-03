import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";

export class DynamoPaymentStore {
  constructor({ region, tableName, endpoint }) {
    const clientConfig = { region };
    if (endpoint) {
      clientConfig.endpoint = endpoint;
      // LocalStack requires dummy credentials when running without AWS IAM
      clientConfig.credentials = {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || "test",
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "test"
      };
    }

    const client = new DynamoDBClient(clientConfig);
    this.docClient = DynamoDBDocumentClient.from(client, {
      marshallOptions: { removeUndefinedValues: true }
    });
    this.tableName = tableName;
  }

  async getByIdempotencyKey(idempotencyKey) {
    const res = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { idempotencyKey },
        ConsistentRead: true
      })
    );
    return res.Item || null;
  }

  async createIfAbsent(record) {
    try {
      await this.docClient.send(
        new PutCommand({
          TableName: this.tableName,
          Item: record,
          ConditionExpression: "attribute_not_exists(idempotencyKey)"
        })
      );
      return { created: true, record };
    } catch (err) {
      if (err?.name === "ConditionalCheckFailedException") {
        const existing = await this.getByIdempotencyKey(record.idempotencyKey);
        return { created: false, record: existing };
      }
      throw err;
    }
  }
}

export class InMemoryPaymentStore {
  constructor() {
    this.items = new Map();
  }

  async getByIdempotencyKey(idempotencyKey) {
    return this.items.get(idempotencyKey) || null;
  }

  async createIfAbsent(record) {
    if (this.items.has(record.idempotencyKey)) {
      return { created: false, record: this.items.get(record.idempotencyKey) };
    }
    this.items.set(record.idempotencyKey, record);
    return { created: true, record };
  }
}
