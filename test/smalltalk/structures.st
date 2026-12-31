"Seeded random numbers, classes with indexed slots, time spans, arithmetic on arrays"
Object variableSubclass: #Slots instanceVariableNames: 'name' classVariableNames: '' package: 'Test'.
| slots r span |
slots := Slots new: 3.
slots at: 2 put: #b.
r := Random seed: 42.
span := Timespan starting: (DateAndTime year: 2026 month: 1 day: 1) duration: 1 day.
{ { slots size. slots at: 1. slots at: 2 }.
  ((1 to: 10) asArray collect: [ :i | r nextInteger: 6 ]).
  (r between: 100 and: 102).
  (r next between: 0 and: 1).
  (Random new seed: 42; nextInteger: 1000000000000) = ((Random seed: 42) nextInteger: 1000000000000).
  (#(1 2 3 4 5) copy shuffleBy: (Random seed: 1)).
  (#(1 2 3) shuffledBy: (Random seed: 1)) asSet size.
  span end.
  (span includes: span start + 23 hours).
  (span includes: span next start).
  #(1 2 3) * 2 + #(10 20 30).
  2 * #(1 2).
  (Float64Array withAll: #(1 2)).
  (#(1 2 3) copyWithoutIndex: 2).
  ('abcab' allRangesOfSubstring: 'ab') size.
  ([ Array new: -1 ] on: Error do: [ :e | e messageText ]) }
