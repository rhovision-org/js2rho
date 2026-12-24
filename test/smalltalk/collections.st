"Collections and streams"
| d s |
d := Dictionary new.
#(#(#a 1) #(#b 2) #(#c 3)) do: [ :each | d at: each first put: each last ].
s := WriteStream on: String new.
d keysAndValuesDo: [ :k :v | s nextPutAll: k; nextPut: $=; print: v ] .
{ s contents.
  (d collect: [ :v | v * v ]) values.
  (d at: #z ifAbsent: [ 'none' ]).
  #(3 1 2) asSortedCollection asArray.
  (#(1 2 3 4) inject: 0 into: [ :a :b | a + b ]).
  ((1 to: 10) select: [ :i | i even ]).
  (#(1 2 2 3) asSet size).
  ('hello world' substrings collect: [ :w | w capitalized ]).
  ('a-b-c' readStream upTo: $-; upTo: $-).
  (OrderedCollection new add: 1; addFirst: 0; add: 2; removeFirst; yourself) }
