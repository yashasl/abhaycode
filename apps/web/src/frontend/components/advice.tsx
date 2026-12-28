const STEPS = {
  package: [
    "Read the known problems on this page and check whether your app uses the affected part.",
    "Update the package, or the package that brings it in, to a fixed version.",
    "Run your tests, commit the new lockfile and scan again.",
  ],
  secret: [
    "Check whether the value is real. If it is only an example, dismiss this finding with a reason.",
    "Make the old value useless: create a new one at the service it belongs to, and turn the old one off.",
    "Load the new value from an environment variable or a secret store, and keep it out of Git.",
    "Look for signs that someone used the old value.",
  ],
  website: [
    "Read what the website sends now and what it should send.",
    "Change the marked place yourself, put the new version online, and check the website again.",
  ],
  code: [
    "Read what the scanner found. It says what to change in this file.",
    "Make the change yourself and try it, for example by building the image or running the workflow.",
    "Commit the change and scan again.",
  ],
};

const NOTES: Record<keyof typeof STEPS, string> = {
  secret: "The value is hidden in the results, and this finding is not sent to the AI. The downloaded copy of the project still contains the value until you delete the project in Abhay.",
  package: "Packages are never sent to the AI. An update can change how your app works, so test it before you use it.",
  website: "The AI does not propose a fix for this file.",
  code: "The AI does not propose a fix here, because Abhay cannot test changes to workflows and Dockerfiles.",
};

/** Next steps for findings that the AI does not fix. */
export function Advice({ kind }: { kind: keyof typeof STEPS }) {
  return (
    <section className="panel min-w-0" aria-labelledby="advice">
      <h2 id="advice">What to do</h2>
      <ol className="mt-2 list-decimal space-y-2 pl-6">
        {STEPS[kind].map((step) => <li key={step}>{step}</li>)}
      </ol>
      <p className="mt-4 text-soft">
        {NOTES[kind]}
      </p>
    </section>
  );
}
