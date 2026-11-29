/** Split a sales reply into short WhatsApp bubbles without cutting a URL. */
export function splitEventSalesReply(text: string, options?: {compact?: boolean}): string[] {
  const paragraphs = [...new Set(text.replace(/\r\n/g, '\n').trim().split(/\n\s*\n/)
    .map(paragraph => paragraph.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean))];
  const bubbles: string[] = [];

  for (const paragraph of paragraphs) {
    const sentences = paragraph.split(/(?<=[.!?])\s+(?=[\p{Lu}¿])/u).filter(Boolean);
    let current = '';
    for (const sentence of sentences) {
      const pieces = splitLongSentence(sentence, 320);
      for (const piece of pieces) {
        const isQuestion = /\?\s*$/.test(piece);
        if (current && (current.length + piece.length + 1 > 240 ||
          (isQuestion && current.length >= 35))) {
          bubbles.push(current);
          current = '';
        }
        current = current ? `${current} ${piece}` : piece;
        if (isQuestion) {
          bubbles.push(current);
          current = '';
        }
      }
    }
    if (current) bubbles.push(current);
  }

  // Compact the opening brochure into three readable notifications, without
  // joining payment keys, amounts or unrelated replies.
  if (bubbles.length >= 4 && /Sou a Fabi/.test(bubbles[0]) &&
      /Sergipe Summit/.test(bubbles[1]) && /palestrantes/i.test(text) && !/R\$/.test(text)) {
    const intro = `${bubbles[0]}\n\n${bubbles[1]}`;
    const tail = bubbles.slice(3).join('\n\n');
    if (intro.length <= 420 && tail.length <= 450) return [intro, bubbles[2], tail].filter(Boolean);
  }
  if(!options?.compact) return bubbles;
  const compact:string[]=[];
  const separate=(value:string)=>/https?:\/\/|CNPJ|Favorecido:/i.test(value);
  for(const bubble of bubbles){
    const previous=compact.at(-1);
    if(previous && !separate(previous) && !separate(bubble) && !/\?\s*$/.test(previous) && previous.length+bubble.length+2<=500) compact[compact.length-1]=`${previous}\n\n${bubble}`;
    else compact.push(bubble);
  }
  return compact;
}

function splitLongSentence(sentence: string, maxLength: number): string[] {
  if (sentence.length <= maxLength) return [sentence];
  const pieces: string[] = [];
  let current = '';
  for (const word of sentence.split(/\s+/)) {
    if (current && current.length + word.length + 1 > maxLength) {
      pieces.push(current);
      current = '';
    }
    current = current ? `${current} ${word}` : word;
  }
  if (current) pieces.push(current);
  return pieces;
}
