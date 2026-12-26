export function Comment({ text }) {
  return <div className="comment" dangerouslySetInnerHTML={{ __html: text }} />; // expect: dangerous-inner-html
}
