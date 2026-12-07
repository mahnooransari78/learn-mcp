# Test Prompts for Semantic Search

## MCP Server URL
```
https://learn-mcp-step-08.learn-mcp-step01.workers.dev/mcp
```

---

## Test Setup

You'll need to test with **two different users**, one from each company:

### User 1: Cedar Ridge Supply
- Login as a user from **Cedar Ridge Supply** (org_id: `org_cedar_ridge`)

### User 2: Brightline Distribution  
- Login as a user from **Brightline Distribution** (org_id: `org_brightline`)

---

## Test 1: Policy Question (Should Find Answer)

**Prompt for Cedar Ridge user:**
```
What discount can I offer to a VIP customer who has been with us for 4 years and spends $200,000 annually?
```

**Expected Result:**
- ✅ Should return passages from Cedar Ridge's discount policy
- ✅ Should cite document name and line number
- ✅ Should mention: "up to 25% discount, requiring VP of Sales approval"
- ✅ Should mention: VIP qualifications (3+ years, $150,000+ annual spend)
- ✅ Similarity score should be above 50% (test mode threshold)

**Prompt for Brightline user:**
```
What discount can I offer to a VIP customer who has been with us for 4 years and spends $200,000 annually?
```

**Expected Result:**
- ✅ Should return passages from Brightline's discount policy (DIFFERENT answer!)
- ✅ Should mention: "up to 20% discount" (Brightline's max is 20%, not 25%)
- ✅ Should mention: VIP qualifications (3+ years, $100,000+ annual spend)
- ✅ Citations should reference Brightline's documents, not Cedar Ridge's

**What This Tests:**
- ✅ Semantic search works (finds "VIP discount" from natural language query)
- ✅ Tenant isolation (each company sees only their own policies)
- ✅ Citations include document and line number
- ✅ Each company gets their own rules (25% vs 20% max discount)

---

## Test 2: Question NOT Covered by Policies (Should Abstain)

**Prompt (try with either company):**
```
What is our policy on employee vacation days?
```

**Expected Result:**
- ✅ Should return: `abstained: true`
- ✅ Should say the policies don't cover this question
- ✅ Should suggest asking a manager or policy owner
- ✅ Should NOT make up an answer

**Alternative off-topic questions to try:**
- "What's the weather forecast for tomorrow?"
- "What are our hiring policies?"
- "How do I request time off?"
- "What's our dress code?"

**What This Tests:**
- ✅ Abstention threshold works (doesn't hallucinate answers)
- ✅ Off-topic queries are rejected (similarity below 50% threshold)
- ✅ System tells user to escalate rather than guessing

---

## Test 3: Product Search by Meaning

**Note:** This test requires products to have embeddings. If products haven't been embedded yet, this will return "No products found."

**Prompt:**
```
Find me something for cold storage
```

**Expected Result (if products are embedded):**
- ✅ Should find refrigeration/cooling products
- ✅ Should match by MEANING, not exact words
- ✅ Should show product name, category, price, similarity score
- ✅ Each company sees only their own products

**Alternative product searches to try:**
- "tools for cutting wire"
- "heavy duty lifting equipment"
- "safety equipment for warehouses"
- "products for organizing inventory"

**What This Tests:**
- ✅ Semantic product search works
- ✅ Finds products without exact keyword match
- ✅ Tenant-scoped (each company sees only their products)

---

## Test 4: Same Question, Different Company Rules (Tenant Isolation)

This is the MOST IMPORTANT test for multi-tenancy.

**Prompt (ask BOTH Cedar Ridge and Brightline users):**
```
What volume discount do we offer on large orders?
```

**Cedar Ridge Expected Result:**
- ✅ Should mention: "7% volume discount"
- ✅ Should mention: "orders over $15,000"
- ✅ Should cite Cedar Ridge's discount-policy.md

**Brightline Expected Result:**
- ✅ Should mention: "5% volume discount" (DIFFERENT from Cedar Ridge!)
- ✅ Should mention: "orders over $10,000" (DIFFERENT threshold!)
- ✅ Should cite Brightline's discount-policy.md

**What This Tests:**
- ✅ **Critical tenant isolation:** Each company gets ONLY their own answer
- ✅ No data leakage between companies
- ✅ Row-level security works correctly
- ✅ Same question → different answers based on who's asking

---

## Test 5: Policy Question in Natural Language

**Prompt:**
```
Can I give a brand new customer a 20% discount?
```

**Cedar Ridge Expected Result:**
- ✅ Should find: "New customers qualify for a maximum 15% discount"
- ✅ Should mention: requires sales manager approval
- ✅ Should implicitly answer: NO, 20% exceeds the 15% maximum

**Brightline Expected Result:**
- ✅ Should find: "New customers qualify for a maximum 10% discount"
- ✅ Should answer: NO, 20% exceeds the 10% maximum

**What This Tests:**
- ✅ Understands intent ("brand new customer" = "new customer")
- ✅ Finds the right policy rule
- ✅ Each company has different limits (15% vs 10%)

---

## Test 6: Edge Case - Multiple Related Passages

**Prompt:**
```
Tell me everything about our discount policies
```

**Expected Result:**
- ✅ Should return top 3 most relevant passages
- ✅ Should cover: new customer discounts, existing customer discounts, VIP discounts
- ✅ All passages should be from the signed-in company only
- ✅ Each passage should have a citation (document, line number)

**What This Tests:**
- ✅ Returns multiple relevant passages (up to 3)
- ✅ Prioritizes by similarity score
- ✅ All results are tenant-scoped

---

## Test 7: Abstention Boundary

**Prompt:**
```
What is our return policy for defective products?
```

**Expected Result:**
- ✅ Should find return policy passages
- ✅ Should mention defective products (if covered in the policy)
- ✅ Should have reasonable similarity score (> 50%)

**Then try a slight variation:**
```
What is our return policy for returned gifts from customers to their customers?
```

**Expected Result:**
- ⚠️ Might abstain (not covered) OR return generic return policy
- ✅ Should NOT make up a specific gift return policy if one doesn't exist

**What This Tests:**
- ✅ Threshold distinguishes between "close enough" and "too far"
- ✅ System doesn't overreach on edge cases

---

## Success Criteria Summary

✅ **Semantic Understanding:** Finds answers without exact keyword matches  
✅ **Citations:** Every answer includes document name and line number  
✅ **Abstention:** Refuses to answer when similarity is too low  
✅ **Tenant Isolation:** Each company sees ONLY their own data  
✅ **Company-Specific Rules:** Same question → different answers per company  
✅ **No Data Leakage:** Cedar Ridge never sees Brightline's data and vice versa  
✅ **Works in Both Clients:** Test in both Claude and ChatGPT  

---

## Debugging Tips

**If abstaining too often:**
- Check similarity scores in the response
- If scores are 40-60%, the threshold (50%) might be too high for test mode
- Real bge-m3 embeddings work better (70%+ threshold recommended)

**If getting wrong company's data:**
- **CRITICAL BUG** - Check tenant context is set correctly
- Verify row-level security policies are enforced
- Check that org_id comes from token, never from tool input

**If no passages found:**
- Run `npm run embed` to load policy documents
- Check that policies exist in `data/policies/<company>/`
- Verify embeddings were created (check policy_passages table)

**If products not found:**
- Products need embeddings in the `description_embedding` column
- Run a script to embed product descriptions (not covered in step 8)
- Product search is a "nice to have" - policy search is the main test

---

## Cross-Client Testing Checklist

### In Claude Desktop:
- [ ] Connect to MCP server URL
- [ ] Sign in as Cedar Ridge user
- [ ] Run all 7 tests above
- [ ] Verify citations, tenant isolation, abstention
- [ ] Sign in as Brightline user  
- [ ] Run Test 4 again (same question, different answer)

### In ChatGPT (Custom MCP Server):
- [ ] Add server in ChatGPT Plugins (developer mode)
- [ ] Sign in as Cedar Ridge user
- [ ] Run Tests 1, 2, 4 (key functionality)
- [ ] Sign in as Brightline user
- [ ] Run Test 4 again (tenant isolation proof)

### Critical Test: Tenant Isolation
The **most important** test is #4: asking the same question as users from different companies and getting company-specific answers. This proves:
1. No data leakage between tenants
2. Row-level security works
3. The semantic search respects tenant boundaries

**If this fails, the multi-tenancy is broken. Everything else is secondary.**
