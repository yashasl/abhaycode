export function Comment({ text }) {
  return <div className="comment" dangerouslySetInnerHTML={{ __html: window.location.hash }} />; // expect: dangerous-inner-html
}

export function StoredComment({ text }) {
  return <div className="comment" dangerouslySetInnerHTML={{ __html: text }} />; // expect: dangerous-inner-html
}
