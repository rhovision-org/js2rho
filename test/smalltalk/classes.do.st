| a s |
a := Account new. a deposit: 10; deposit: 5.
s := Savings new. s deposit: 10.
{ a printString. s printString. a balance. s class superclass name.
  a firstOver: 2 in: #(1 2 3 4). a firstOver: 9 in: #(1 2 3).
  [ a deposit: 0 ] on: Error do: [ :e | e messageText ].
  Account count. (s isKindOf: Account). (a respondsTo: #deposit:). (a perform: #balance) }
