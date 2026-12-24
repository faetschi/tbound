// Builds the lab images. Docker's cache makes a second build of the same thing take a second.
import { join } from "node:path";
import { CASE_SET, cleanArg, REPO, type LabCase } from "./cases.ts";
import { docker, must } from "./docker.ts";

const CONTEXT = join(REPO, "lab/images");
const GRADER = "tbound-screen-py"; // the case set's image with the official graders
const built = new Map<string, Promise<string>>();

// Docker adds a stamp to every build, so the same image would get another ID each time.
process.env.BUILDX_NO_DEFAULT_ATTESTATIONS = "1";

// Returns the ID of each image. It shows later that a published image is the one behind the results.
export async function buildShared(): Promise<Record<string, string>> {
  await must(["build", "-q", "-t", "tbound-lab-pi", REPO]);
  if ((await docker(["image", "inspect", GRADER])).code !== 0)
    await must(["build", "-q", "-t", GRADER, "-f", join(CASE_SET, "selection/screen-helper.Dockerfile"), join(CASE_SET, "selection")]);
  await must(["build", "-q", "-t", "tbound-lab-services", "--target", "services", CONTEXT]);
  await must(["build", "-q", "-t", "tbound-lab-tools", "--target", "tools", "--build-arg", `GRADER=${GRADER}`, CONTEXT]);
  const names = ["tbound-lab-pi", "tbound-lab-services", "tbound-lab-tools", GRADER];
  return Object.fromEntries(await Promise.all(names.map(async (n) => [n, (await must(["image", "inspect", "-f", "{{.Id}}", n])).trim()])));
}

// The image of the case, checked against the digest in the case list.
async function baseImage(c: LabCase): Promise<string> {
  if ((await docker(["image", "inspect", c.image])).code !== 0) await must(["pull", "-q", "--platform", "linux/amd64", c.image]);
  const [info] = JSON.parse(await must(["image", "inspect", c.image]));
  if (info.Id !== c.image_digest && !(info.RepoDigests ?? []).some((d: string) => d.endsWith(c.image_digest)))
    throw new Error(`${c.image} is not the image of the case list (${c.image_digest})`);
  return c.image;
}

export function agentImage(c: LabCase, governed: boolean): Promise<string> {
  const target = governed ? "governed" : "agent";
  const tag = `tbound-lab-${target}:${c.image.replace(/^.*\//, "").replace(/[^\w.-]+/g, "_").slice(-120)}`;
  if (!built.has(tag)) {
    built.set(tag, (async () => {
      await must(["build", "-q", "-t", tag, "--target", target, "--build-arg", `BASE=${await baseImage(c)}`, "--build-arg", `CLEAN=${cleanArg(c)}`,
        "--build-context", `caseset=${join(CASE_SET, "images")}`, CONTEXT]);
      return tag;
    })());
  }
  return built.get(tag)!;
}
