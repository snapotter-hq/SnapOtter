/**
 * One user's batch must not hold up everyone queued behind it. Files used to
 * run strictly first come, first served, so a single image waited for every
 * file of a 100-file batch that arrived a moment earlier.
 */
import { randomUUID } from "node:crypto";
import { FlowProducer, Queue, Worker } from "bullmq";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createBullMQConnection } from "../../../apps/api/src/jobs/connection.js";
import { getFlowProducer } from "../../../apps/api/src/jobs/enqueue.js";
import { batchFilePriority } from "../../../apps/api/src/jobs/types.js";
import { fixtures, readFixture } from "../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../test-server.js";

const PNG = readFixture(fixtures.image.base.png200);

interface Node {
  name: string;
  opts?: { priority?: number };
  children?: Node[];
}

describe("batch queue fairness", () => {
  it("runs single jobs first, then alternates between two batches", async () => {
    const work = `fairness-${randomUUID()}`;
    const parents = `${work}-parents`;
    const connection = createBullMQConnection();
    const queue = new Queue(work, { connection });
    const parentQueue = new Queue(parents, { connection });
    const producer = new FlowProducer({ connection });
    const order: string[] = [];
    let worker: Worker | undefined;
    try {
      for (const batch of ["a", "b"]) {
        await producer.add({
          name: batch,
          queueName: parents,
          children: [0, 1, 2].map((i) => ({
            name: `${batch}${i}`,
            queueName: work,
            opts: { priority: batchFilePriority(i) },
          })),
        });
      }
      await queue.add("single", {});

      worker = new Worker(work, async (job) => void order.push(job.name), {
        connection: createBullMQConnection(),
        concurrency: 1,
      });
      await vi.waitFor(() => expect(order).toHaveLength(7), { timeout: 15_000 });

      expect(order).toEqual(["single", "a0", "b0", "a1", "b1", "a2", "b2"]);
    } finally {
      await worker?.close();
      await queue.obliterate({ force: true });
      await parentQueue.obliterate({ force: true });
      await producer.close();
      await queue.close();
      await parentQueue.close();
    }
  });

  describe("routes", () => {
    let testApp: TestApp;
    let token: string;

    beforeAll(async () => {
      testApp = await buildTestApp();
      token = await loginAsAdmin(testApp.app);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });
    afterAll(async () => {
      await testApp.cleanup();
    });

    /** Post to a route and return the flow it queued, which still runs. */
    async function queuedFlow(
      url: string,
      files: string[],
      field: { name: string; content: string },
    ): Promise<Node> {
      const add = vi.spyOn(getFlowProducer(), "add");
      const { body, contentType } = createMultipartPayload([
        ...files.map((filename) => ({
          name: "file",
          filename,
          contentType: "image/png",
          content: PNG,
        })),
        field,
      ]);
      const res = await testApp.app.inject({
        method: "POST",
        url,
        headers: { "content-type": contentType, authorization: `Bearer ${token}` },
        body,
      });
      expect([200, 202], res.body.slice(0, 300)).toContain(res.statusCode);
      return add.mock.calls[0][0] as unknown as Node;
    }

    const priorities = (node: Node): Array<number | undefined> => [
      node.opts?.priority,
      ...(node.children ?? []).flatMap(priorities),
    ];
    const steps = {
      name: "pipeline",
      content: JSON.stringify({
        steps: [
          { toolId: "resize", settings: { width: 50 } },
          { toolId: "rotate", settings: { angle: 90 } },
        ],
      }),
    };

    it("numbers a tool batch's files", async () => {
      const flow = await queuedFlow("/api/v1/tools/image/resize/batch", ["a.png", "b.png"], {
        name: "settings",
        content: JSON.stringify({ width: 50 }),
      });
      expect(flow.children?.map((child) => child.opts?.priority)).toEqual([1, 2]);
    });

    it("gives every step of a pipeline batch file that file's number", async () => {
      const flow = await queuedFlow("/api/v1/pipeline/batch", ["a.png", "b.png"], steps);
      expect(flow.children?.map(priorities)).toEqual([
        [1, 1, 1],
        [2, 2, 2],
      ]);
    });

    it("leaves a single-file pipeline ahead of batches", async () => {
      const flow = await queuedFlow("/api/v1/pipeline/execute", ["a.png"], steps);
      expect(priorities(flow)).toEqual([undefined, undefined, undefined]);
    });
  });
});
