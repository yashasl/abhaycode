export function Comment({ text }) {
  return <div className="comment" dangerouslySetInnerHTML={{ __html: window.location.hash }} />; // expect: dangerous-inner-html
}
