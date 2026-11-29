"""One-time default login and demonstration workspace content."""
import json
from datetime import date, timedelta
from werkzeug.security import generate_password_hash


def ensure_default_data(conn):
    user = conn.execute("SELECT id FROM users WHERE username='admin'").fetchone()
    if user is None:
        cur = conn.execute(
            "INSERT INTO users (username, password_hash) VALUES (?, ?)",
            ("admin", generate_password_hash("admin123")),
        )
        user_id = cur.lastrowid
    else:
        user_id = int(user["id"])

    if conn.execute("SELECT 1 FROM app_meta WHERE key='demo_data_v1'").fetchone():
        conn.commit()
        return

    existing = conn.execute(
        "SELECT (SELECT COUNT(*) FROM notes WHERE user_id=?) + "
        "(SELECT COUNT(*) FROM tasks WHERE user_id=?) AS total",
        (user_id, user_id),
    ).fetchone()["total"]
    if existing:
        conn.execute("INSERT INTO app_meta (key,value) VALUES ('demo_data_v1','skipped-existing-data')")
        conn.commit()
        return

    folder_specs = [
        ("GATE CSE", None), ("Operating Systems", "GATE CSE"), ("DBMS", "GATE CSE"),
        ("Computer Networks", "GATE CSE"), ("Data Structures", "GATE CSE"),
        ("Theory of Computation", "GATE CSE"), ("Computer Organization", "GATE CSE"),
        ("Programming", None), ("Python", "Programming"), ("Java", "Programming"),
        ("Web Development", None), ("Project Lab", None), ("Planning", "Project Lab"),
    ]
    folder_ids = {}
    for name, parent in folder_specs:
        cur = conn.execute(
            "INSERT INTO folders (user_id,name,parent_id) VALUES (?,?,?)",
            (user_id, name, folder_ids.get(parent) if parent else None),
        )
        folder_ids[name] = cur.lastrowid

    text_notes = [
        ("GATE CSE: 90-day revision loop", "Use three passes: concept recall, topic-wise PYQs, and timed mixed tests. Keep an error log with the reason for every wrong answer: concept gap, calculation, misread, or time pressure. Revisit the log every Sunday.", "GATE CSE", "yellow", True),
        ("Process vs thread", "A process owns an address space and resources. Threads in the same process share code, data, and open files, but each thread has its own stack and register context. Context switches between processes are usually heavier because memory mappings may change.", "Operating Systems", "blue", True),
        ("CPU scheduling quick comparison", "FCFS is simple but can cause the convoy effect. SJF minimises average waiting time when burst lengths are known. Round Robin is responsive for time-sharing; a very large quantum behaves like FCFS, while a very small quantum increases context-switch overhead.", "Operating Systems", "green", False),
        ("Deadlock: four necessary conditions", "Mutual exclusion, hold and wait, no preemption, and circular wait must all hold for deadlock. Breaking any one condition prevents deadlock. Prevention removes a condition; avoidance checks whether a safe state remains possible; detection allows deadlock and then recovers.", "Operating Systems", "pink", False),
        ("Paging and address translation", "A virtual address is split into a page number and offset. The page number indexes the page table to obtain a frame number; the offset is unchanged. A TLB caches recent translations. On a TLB miss, the page table is consulted; a missing valid mapping can cause a page fault.", "Operating Systems", "purple", False),
        ("DBMS: normal forms at a glance", "1NF requires atomic attribute values. 2NF removes partial dependency of a non-prime attribute on a proper subset of a candidate key. 3NF removes problematic transitive dependencies. BCNF requires every non-trivial functional dependency X → Y to have X as a superkey.", "DBMS", "yellow", True),
        ("ACID transaction properties", "Atomicity: all effects happen or none do. Consistency: constraints remain valid. Isolation: concurrent transactions behave as though appropriately serialised. Durability: committed changes survive failures. Remember that isolation levels trade strictness for concurrency.", "DBMS", "blue", False),
        ("Indexing: clustered vs secondary", "A clustered index determines the physical or primary organisation of rows, so a table normally has one such ordering. A secondary index provides another access path and points to the matching rows. Indexes speed selected reads but add storage and write-maintenance cost.", "DBMS", "green", False),
        ("SQL joins: choose by result shape", "INNER JOIN keeps matching pairs. LEFT JOIN preserves every row from the left input and fills unmatched right columns with NULL. RIGHT JOIN mirrors that behaviour. FULL OUTER JOIN preserves unmatched rows from both sides. A join condition belongs in ON when outer-join preservation matters.", "DBMS", "pink", False),
        ("OSI model memory cue", "Physical moves bits; Data Link frames and handles local delivery; Network routes packets; Transport provides end-to-end process delivery; Session manages dialogs; Presentation handles representation; Application exposes network services. TCP/IP groups these functions into fewer layers.", "Computer Networks", "purple", True),
        ("TCP three-way handshake", "The client sends SYN with an initial sequence number. The server replies SYN-ACK, acknowledging the client sequence and advertising its own. The client sends ACK. After this exchange, both sides have synchronised sequence state and can send application data.", "Computer Networks", "yellow", False),
        ("IPv4 subnetting checklist", "For a prefix /p, host bits = 32 − p. A conventional subnet has 2^(32−p) addresses; usable host counts usually subtract network and broadcast addresses for ordinary IPv4 subnets. Find the block size in the changing octet, then identify the network and broadcast boundaries.", "Computer Networks", "blue", False),
        ("Distance vector vs link state", "Distance-vector protocols exchange route estimates with neighbours and use Bellman-Ford-style updates. Link-state protocols flood topology information and run a shortest-path algorithm locally. Compare convergence, control traffic, topology knowledge, and loop-handling mechanisms.", "Computer Networks", "green", False),
        ("Big-O analysis checklist", "Count the dominant operation as input size grows. Drop constant factors and lower-order terms. Sequential loops add; nested loops often multiply; repeatedly halving or doubling a variable commonly produces logarithmic behaviour. State the input variable and distinguish worst, average, and best cases.", "Data Structures", "pink", True),
        ("Binary search: preconditions and invariant", "Binary search requires a monotonic or sorted search space. Maintain a range that still contains any possible answer. Each iteration discards at least half the candidates, giving O(log n) time. For answer-space search, define a monotonic feasibility predicate before writing the loop.", "Data Structures", "yellow", False),
        ("BFS and DFS comparison", "BFS explores by distance in an unweighted graph and can find a shortest path in number of edges. DFS explores deeply before backtracking and is useful for connected components, cycle detection, and topological reasoning. Both run in O(V + E) with adjacency lists.", "Data Structures", "blue", False),
        ("Hash table collision strategies", "Separate chaining stores multiple entries per bucket. Open addressing probes for another slot: linear probing is cache-friendly but clusters; quadratic probing changes the probe gap; double hashing uses a second hash to reduce patterns. Resizing keeps load factor under control.", "Data Structures", "purple", False),
        ("DFA and NFA essentials", "A DFA has exactly one transition for each state-symbol pair. An NFA may have multiple or epsilon transitions. They recognise the same class of languages: regular languages. Subset construction converts an NFA into an equivalent DFA, potentially with exponentially many states.", "Theory of Computation", "green", True),
        ("Regular expressions and regular languages", "Union, concatenation, and Kleene star describe regular languages. For every regular expression there is an equivalent finite automaton, and vice versa. When proving a language is not regular, the pumping lemma is a contradiction tool; it does not by itself prove regularity.", "Theory of Computation", "pink", False),
        ("Context-free grammar ambiguity", "A grammar is ambiguous if at least one string has more than one parse tree or leftmost derivation. Precedence and associativity rules can remove ambiguity from expression grammars. Some context-free languages are inherently ambiguous, so no unambiguous grammar exists for them.", "Theory of Computation", "yellow", False),
        ("Cache mapping comparison", "Direct mapping places each memory block in one cache line. Fully associative mapping allows any line. Set-associative mapping chooses a set and then any way within it. More associativity can reduce conflict misses, but lookup and replacement logic become more complex.", "Computer Organization", "blue", False),
        ("Pipeline hazards", "Structural hazards arise when hardware resources conflict. Data hazards arise from dependencies between instructions; forwarding and stalls can help. Control hazards come from branches and jumps; prediction and speculative execution reduce the penalty. Always track which stage produces and consumes a value.", "Computer Organization", "purple", False),
        ("Boolean algebra identities", "Useful identities include A + 0 = A, A·1 = A, A + A = A, A·A = A, A + A' = 1, and A·A' = 0. De Morgan's laws are (A + B)' = A'B' and (AB)' = A' + B'. Apply them carefully before simplifying a circuit.", "GATE CSE", "green", False),
        ("HTTP request lifecycle", "A client resolves the host, establishes the required transport connection, sends a request line and headers, and optionally sends a body. The server responds with a status code, headers, and body. HTTPS adds TLS protection. Use GET for retrieval and safe/idempotent semantics; use POST for actions that submit data.", "Web Development", "pink", False),
        ("Project brief: define a useful MVP", "Write the user problem in one sentence, identify the primary user, and list the smallest workflow that proves value. Separate must-have from later features. Define measurable acceptance criteria, the data model, failure states, and a demo path before building the interface.", "Planning", "yellow", False),
    ]
    for title, body, folder, color, pinned in text_notes:
        payload = json.dumps({"version": 1, "blocks": [{"type": "text", "content": body}]})
        conn.execute(
            """INSERT INTO notes (user_id,title,content,is_code,language,color,width,height,folder_id,pinned)
               VALUES (?,?,?,0,'plaintext',?,640,220,?,?)""",
            (user_id, title, payload, color, folder_ids[folder], int(pinned)),
        )

    code_snippets = [
        ("Python · iterative binary search", "python", """def binary_search(values, target):
    low, high = 0, len(values) - 1
    while low <= high:
        mid = low + (high - low) // 2
        if values[mid] == target:
            return mid
        if values[mid] < target:
            low = mid + 1
        else:
            high = mid - 1
    return -1""", "Data Structures"),
        ("Python · merge sort", "python", """def merge_sort(items):
    if len(items) <= 1:
        return items
    mid = len(items) // 2
    left, right = merge_sort(items[:mid]), merge_sort(items[mid:])
    merged, i, j = [], 0, 0
    while i < len(left) and j < len(right):
        if left[i] <= right[j]: merged.append(left[i]); i += 1
        else: merged.append(right[j]); j += 1
    return merged + left[i:] + right[j:]""", "Data Structures"),
        ("Python · quick sort partition", "python", """def partition(a, low, high):
    pivot, boundary = a[high], low
    for scan in range(low, high):
        if a[scan] <= pivot:
            a[boundary], a[scan] = a[scan], a[boundary]
            boundary += 1
    a[boundary], a[high] = a[high], a[boundary]
    return boundary""", "Data Structures"),
        ("Python · breadth-first search", "python", """from collections import deque

def bfs(graph, start):
    seen, queue, order = {start}, deque([start]), []
    while queue:
        node = queue.popleft(); order.append(node)
        for neighbour in graph[node]:
            if neighbour not in seen:
                seen.add(neighbour); queue.append(neighbour)
    return order""", "Data Structures"),
        ("Python · depth-first search", "python", """def dfs(graph, start):
    seen, order = set(), []
    def visit(node):
        seen.add(node); order.append(node)
        for neighbour in graph[node]:
            if neighbour not in seen: visit(neighbour)
    visit(start)
    return order""", "Data Structures"),
        ("Python · Dijkstra shortest paths", "python", """import heapq

def dijkstra(graph, source):
    dist = {node: float('inf') for node in graph}
    dist[source] = 0
    heap = [(0, source)]
    while heap:
        cost, node = heapq.heappop(heap)
        if cost != dist[node]: continue
        for nxt, weight in graph[node]:
            candidate = cost + weight
            if candidate < dist[nxt]:
                dist[nxt] = candidate
                heapq.heappush(heap, (candidate, nxt))
    return dist""", "Data Structures"),
        ("Python · two sum with a map", "python", """def two_sum(nums, target):
    seen = {}
    for index, value in enumerate(nums):
        needed = target - value
        if needed in seen: return seen[needed], index
        seen[value] = index
    return None""", "Data Structures"),
        ("Python · valid parentheses", "python", """def is_valid(text):
    pairs = {')': '(', ']': '[', '}': '{'}
    stack = []
    for char in text:
        if char in '([{': stack.append(char)
        elif char in pairs:
            if not stack or stack.pop() != pairs[char]: return False
    return not stack""", "Data Structures"),
        ("Python · reverse linked list", "python", """def reverse_list(head):
    previous, current = None, head
    while current:
        following = current.next
        current.next = previous
        previous, current = current, following
    return previous""", "Data Structures"),
        ("Python · recursive factorial", "python", """def factorial(n):
    if n < 0: raise ValueError('n must be non-negative')
    return 1 if n < 2 else n * factorial(n - 1)""", "Data Structures"),
        ("Python · memoised Fibonacci", "python", """from functools import lru_cache

@lru_cache(maxsize=None)
def fib(n):
    if n < 0: raise ValueError('n must be non-negative')
    return n if n < 2 else fib(n - 1) + fib(n - 2)""", "Data Structures"),
        ("Python · longest unique substring", "python", """def longest_unique_length(text):
    last_seen, left, best = {}, 0, 0
    for right, char in enumerate(text):
        if char in last_seen and last_seen[char] >= left:
            left = last_seen[char] + 1
        last_seen[char] = right
        best = max(best, right - left + 1)
    return best""", "Data Structures"),
        ("Python · stack using a list", "python", """class Stack:
    def __init__(self): self._items = []
    def push(self, value): self._items.append(value)
    def pop(self):
        if not self._items: raise IndexError('pop from empty stack')
        return self._items.pop()
    def peek(self): return self._items[-1] if self._items else None""", "Python"),
        ("Python · queue with deque", "python", """from collections import deque

class Queue:
    def __init__(self): self._items = deque()
    def enqueue(self, value): self._items.append(value)
    def dequeue(self):
        if not self._items: raise IndexError('dequeue from empty queue')
        return self._items.popleft()""", "Python"),
        ("Python · binary tree inorder", "python", """def inorder(root):
    result = []
    def walk(node):
        if node is None: return
        walk(node.left)
        result.append(node.value)
        walk(node.right)
    walk(root)
    return result""", "Data Structures"),
        ("Python · union-find", "python", """class DisjointSet:
    def __init__(self, n):
        self.parent, self.rank = list(range(n)), [0] * n
    def find(self, x):
        if self.parent[x] != x: self.parent[x] = self.find(self.parent[x])
        return self.parent[x]
    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a == b: return False
        if self.rank[a] < self.rank[b]: a, b = b, a
        self.parent[b] = a
        if self.rank[a] == self.rank[b]: self.rank[a] += 1
        return True""", "Data Structures"),
        ("SQL · second highest salary", "sql", """SELECT MAX(salary) AS second_highest_salary
FROM Employee
WHERE salary < (SELECT MAX(salary) FROM Employee);""", "DBMS"),
        ("SQL · department headcount", "sql", """SELECT department_id, COUNT(*) AS employee_count
FROM Employee
GROUP BY department_id
ORDER BY employee_count DESC;""", "DBMS"),
        ("SQL · find duplicate email values", "sql", """SELECT email, COUNT(*) AS occurrences
FROM Customer
GROUP BY email
HAVING COUNT(*) > 1;""", "DBMS"),
        ("SQL · transaction example", "sql", """BEGIN TRANSACTION;
UPDATE Accounts SET balance = balance - 500 WHERE id = 10;
UPDATE Accounts SET balance = balance + 500 WHERE id = 20;
COMMIT;""", "DBMS"),
        ("SQL · left anti-join", "sql", """SELECT c.customer_id, c.name
FROM Customer AS c
LEFT JOIN Orders AS o ON o.customer_id = c.customer_id
WHERE o.order_id IS NULL;""", "DBMS"),
        ("Java · palindrome check", "java", """static boolean isPalindrome(String value) {
    int left = 0, right = value.length() - 1;
    while (left < right) {
        if (value.charAt(left++) != value.charAt(right--)) return false;
    }
    return true;
}""", "Java"),
        ("Java · selection sort", "java", """static void selectionSort(int[] a) {
    for (int i = 0; i < a.length - 1; i++) {
        int min = i;
        for (int j = i + 1; j < a.length; j++) if (a[j] < a[min]) min = j;
        int temp = a[i]; a[i] = a[min]; a[min] = temp;
    }
}""", "Java"),
        ("Java · binary tree height", "java", """static int height(Node node) {
    if (node == null) return 0;
    return 1 + Math.max(height(node.left), height(node.right));
}""", "Java"),
        ("Java · frequency map", "java", """Map<Character, Integer> counts = new HashMap<>();
for (char ch : text.toCharArray()) {
    counts.put(ch, counts.getOrDefault(ch, 0) + 1);
}""", "Java"),
        ("C · maximum array value", "c", """#include <limits.h>

int max_value(const int a[], int n) {
    int best = INT_MIN;
    for (int i = 0; i < n; ++i) if (a[i] > best) best = a[i];
    return best;
}""", "Programming"),
        ("C · count set bits", "c", """unsigned int count_bits(unsigned int n) {
    unsigned int count = 0;
    while (n) { n &= (n - 1); ++count; }
    return count;
}""", "Programming"),
        ("C++ · generic stack container", "cpp", """template <typename T>
class Stack {
    std::vector<T> data;
public:
    void push(const T& value) { data.push_back(value); }
    void pop() { if (!data.empty()) data.pop_back(); }
    const T* top() const { return data.empty() ? nullptr : &data.back(); }
    bool empty() const { return data.empty(); }
};""", "Programming"),
        ("JavaScript · debounce helper", "javascript", """function debounce(callback, delay = 250) {
  let timerId;
  return (...args) => {
    clearTimeout(timerId);
    timerId = setTimeout(() => callback(...args), delay);
  };
}""", "Web Development"),
        ("JavaScript · safe JSON fetch", "javascript", """async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}""", "Web Development"),
        ("JavaScript · group by key", "javascript", """function groupBy(items, keyOf) {
  return items.reduce((groups, item) => {
    const key = keyOf(item);
    (groups[key] ??= []).push(item);
    return groups;
  }, {});
}""", "Web Development"),
        ("HTML · accessible search form", "htmlmixed", """<form role="search" action="/search">
  <label for="site-query">Search the site</label>
  <input id="site-query" name="q" type="search" required>
  <button type="submit">Search</button>
</form>""", "Web Development"),
        ("CSS · responsive card grid", "css", """.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: 1rem;
}
.card { min-width: 0; }""", "Web Development"),
        ("Python · IPv4 host count", "python", """def usable_ipv4_hosts(prefix):
    if not 0 <= prefix <= 32:
        raise ValueError('prefix must be between 0 and 32')
    addresses = 1 << (32 - prefix)
    return addresses if prefix >= 31 else max(0, addresses - 2)""", "Computer Networks"),
        ("Python · LRU cache pattern", "python", """from functools import lru_cache

@lru_cache(maxsize=128)
def load_record(record_id):
    return {"id": record_id, "label": f"Record {record_id}"}""", "Python"),
        ("Python · topological sort", "python", """from collections import deque

def topological_order(graph):
    indegree = {node: 0 for node in graph}
    for neighbours in graph.values():
        for node in neighbours: indegree[node] = indegree.get(node, 0) + 1
    queue = deque(n for n, degree in indegree.items() if degree == 0)
    order = []
    while queue:
        node = queue.popleft(); order.append(node)
        for nxt in graph.get(node, []):
            indegree[nxt] -= 1
            if indegree[nxt] == 0: queue.append(nxt)
    return order if len(order) == len(indegree) else None""", "Data Structures"),
    ]
    colors = ["blue", "green", "purple", "yellow", "pink", "grey"]
    for index, (title, language, source, folder) in enumerate(code_snippets):
        payload = json.dumps({"version": 1, "blocks": [{"type": "code", "language": language, "content": source, "width": 720, "height": 240}]})
        conn.execute(
            """INSERT INTO notes (user_id,title,content,is_code,language,color,width,height,folder_id,pinned)
               VALUES (?,?,?,1,?,?,720,240,?,?)""",
            (user_id, title, payload, language, colors[index % len(colors)], folder_ids[folder], int(index in (0, 15, 23))),
        )

    today = date.today()
    tasks = [
        ("Revise OS scheduling algorithms", "Compare FCFS, SJF, priority scheduling, and Round Robin with one worked example each.", "high", 0, "yellow", 0),
        ("Solve 25 DBMS normalization PYQs", "Record the candidate key and functional dependencies before selecting a normal form.", "high", 1, "pink", 0),
        ("Draw the TCP/IP and OSI mapping", "Make a one-page layer mapping with examples of protocols at each layer.", "medium", 2, "blue", 0),
        ("Implement and test binary search", "Cover empty arrays, one element, duplicates, and absent targets.", "medium", 3, "green", 0),
        ("Review the GATE error log", "Group mistakes by concept gap, careless calculation, and time management.", "high", 4, "purple", 0),
        ("Prepare a 30-minute mixed quiz", "Select questions from OS, DBMS, CN, and DSA without topic labels.", "medium", 5, "yellow", 0),
        ("Refactor the project upload flow", "Validate file type and size, show useful errors, and verify delete handling.", "low", 7, "blue", 0),
        ("Write SQL join practice queries", "Create examples for inner, left, anti-join, and grouped aggregates.", "medium", 8, "green", 0),
        ("Create a TOC revision sheet", "Summarise DFA, NFA, regular expressions, CFG, and ambiguity.", "medium", 10, "pink", 0),
        ("Back up the demo workspace", "Export the Notes and Code data to JSON and verify the restore workflow.", "low", 12, "purple", 0),
        ("Complete cache mapping flashcards", "Practise direct, fully associative, and set-associative address breakdowns.", "low", None, "yellow", 0),
        ("Check the weekly study review", "Choose the next three weak topics based on PYQ accuracy and revision delay.", "medium", 14, "grey", 1),
    ]
    for title, details, priority, offset, color, completed in tasks:
        due = (today + timedelta(days=offset)).isoformat() if offset is not None else None
        conn.execute(
            "INSERT INTO tasks (user_id,title,details,priority,due_date,color,completed) VALUES (?,?,?,?,?,?,?)",
            (user_id, title, details, priority, due, color, completed),
        )

    conn.execute("INSERT INTO app_meta (key,value) VALUES ('demo_data_v1','seeded')")
    conn.commit()
