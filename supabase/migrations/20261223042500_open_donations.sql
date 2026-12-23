insert into public.practice_donations(id,listing,stage,partner,pickup_start,history)
select 80+p.id,jsonb_set(p.listing,'{title}',to_jsonb(t.title)),t.stage,null,
  now()+interval '2 hours'+p.id*interval '45 minutes',
  jsonb_build_array(jsonb_build_object('stage',0,'role','donor','at',now())) ||
  case when t.stage=1 then jsonb_build_array(jsonb_build_object('stage',1,'role','admin','at',now())) else '[]'::jsonb end
from public.practice_donations p join (values
(0,'Vegetable pulao with mint raita',0),(1,'Wholegrain buns and bread rolls',1),
(2,'Masala dosa with tomato chutney',1),(3,'Papaya and banana baskets',1),
(4,'Rajma with steamed rice',1),(5,'Foxtail millet khichdi',1),
(6,'Chapati with mixed vegetable curry',1),(7,'Lemon sevai with peanuts',1),
(8,'Sealed rice and lentil packets',1),(9,'Chickpea curry and jeera rice',1),
(10,'Tomato rice with curd',1),(11,'Fresh multigrain loaves',1),
(12,'Rava idli and sambar',1),(13,'Oranges and pomegranates',0),
(14,'Dal tadka and basmati rice',0),(15,'Ragi mudde with greens',0),
(16,'Paneer wraps with salad',0),(17,'Vegetable biryani and salan',0),
(18,'Packaged oats and poha',0),(19,'Pumpkin curry with rotis',0)
) t(id,title,stage) on p.id=t.id
on conflict(id) do nothing;
