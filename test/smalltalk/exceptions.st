"Handlers run where the error is signalled; the stack unwinds when they return"
| log |
log := OrderedCollection new.
[ [ log add: 1. Error signal: 'x' ] ensure: [ log add: 3 ] ] on: Error do: [ :e | log add: 2 ].
{ log asArray.
  [ 1 / 0 ] on: ZeroDivide do: [ :e | e return: #inf ].
  [ (Warning signal: 'w') + 1 ] on: Warning do: [ :e | e resume: 41 ].
  [ 3 foo: 4 ] on: MessageNotUnderstood do: [ :e | e messageText ].
  [ [ Error signal: 'inner' ] on: ZeroDivide do: [ :e | 0 ] ] on: Error do: [ :e | e messageText ].
  [ [ Error signal: 'again' ] on: Error do: [ :e | e pass ] ] on: Error do: [ :e | e messageText , '!' ].
  [ #(1 2) at: 5 ] on: SubscriptOutOfBounds do: [ :e | e class name ] }
